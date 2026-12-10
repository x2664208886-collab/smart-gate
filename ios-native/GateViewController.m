#import "GateViewController.h"
#import "ZJTKit.h"
#import <WebKit/WebKit.h>
#import <CoreBluetooth/CoreBluetooth.h>

static NSString *jsonStr(NSString *s) {
    NSData *d = [NSJSONSerialization dataWithJSONObject:@[s ?: @""] options:0 error:nil];
    if (!d) return @"\"\"";
    NSString *arr = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
    return [arr substringWithRange:NSMakeRange(1, arr.length - 2)];
}

@interface GateViewController () <WKNavigationDelegate>
@end

@implementation GateViewController {
    WKWebView *webView;
    ZJTKit *kit;
    NSMutableArray<ZJTDeviceInfo *> *scanDevices;
    NSString *pendingDeviceId;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = [UIColor colorWithWhite:0.05 alpha:1];

    kit = [ZJTKit shared];
    scanDevices = [NSMutableArray array];

    __weak typeof(self) wself = self;
    kit.logHandler = ^(NSString *line) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [wself js:[NSString stringWithFormat:@"window.zjtLog(%@);", jsonStr(line)]];
        });
    };
    kit.stateHandler = ^(ZJTLinkState st, NSError *e) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [wself js:@"window.zjtOnState && window.zjtOnState();"];
        });
    };

    WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
    cfg.allowsInlineMediaPlayback = YES;

    webView = [[WKWebView alloc] initWithFrame:self.view.bounds configuration:cfg];
    webView.navigationDelegate = self;
    webView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    webView.backgroundColor = [UIColor colorWithWhite:0.05 alpha:1];
    webView.scrollView.backgroundColor = [UIColor colorWithWhite:0.05 alpha:1];
    [self.view addSubview:webView];

    NSURL *base = [[NSBundle mainBundle] bundleURL];
    NSURL *index = [base URLByAppendingPathComponent:@"www/index.html"];
    if ([[NSFileManager defaultManager] fileExistsAtPath:index.path]) {
        [webView loadFileURL:index allowingReadAccessToURL:base];
    } else {
        [self js:@"document.write('www/index.html not found');"];
    }
}

- (void)js:(NSString *)code {
    [webView evaluateJavaScript:code completionHandler:nil];
}

/* 页面加载完成后注入原生标志，JS 据此判断走桥接分支 */
- (void)webView:(WKWebView *)wv didFinishNavigation:(WKNavigation *)navigation {
    [self js:@"window.zjtNative = true;"];
    [self js:@"window.zjtLog && window.zjtLog(\"BRIDGE ready (native=true)\");"];
}

/* ---------- JS -> 原生（URL Scheme 桥：zjt://bridge?d=<json>） ---------- */
- (void)webView:(WKWebView *)wv decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    NSURL *u = action.request.URL;
    if ([u.scheme isEqualToString:@"zjt"]) {
        NSString *dataStr = nil;
        for (NSURLQueryItem *item in [[NSURLComponents componentsWithURL:u resolvingAgainstBaseURL:NO] queryItems]) {
            if ([item.name isEqualToString:@"d"]) dataStr = item.value;
        }
        if (dataStr) {
            NSData *jd = [dataStr dataUsingEncoding:NSUTF8StringEncoding];
            NSDictionary *m = [NSJSONSerialization JSONObjectWithData:jd options:0 error:nil];
            if ([m isKindOfClass:[NSDictionary class]]) [self handleBridge:m];
        }
        decisionHandler(WKNavigationActionPolicyCancel);
        return;
    }
    decisionHandler(WKNavigationActionPolicyAllow);
}

- (void)handleBridge:(NSDictionary *)m {
    NSString *type = m[@"type"];
    if ([type isEqualToString:@"scan"]) {
        [self doScan];
    } else if ([type isEqualToString:@"connect"]) {
        [self doConnect:m[@"deviceId"] password:m[@"password"] ?: @"12345678"];
    } else if ([type isEqualToString:@"write"]) {
        [self doWrite:m[@"hex"]];
    } else if ([type isEqualToString:@"disconnect"]) {
        [kit disconnect];
    }
}

- (void)doScan {
    // 蓝牙权限检查
    if (@available(iOS 13.0, *)) {
        CBManagerAuthorization auth = [CBCentralManager authorization];
        if (auth == CBManagerAuthorizationDenied || auth == CBManagerAuthorizationRestricted) {
            [self js:@"window.zjtLog(\"蓝牙权限被拒，请到 设置→隐私与安全→蓝牙 打开\");"];
            [self js:@"window.zjtDevices && window.zjtDevices([]);"];
            return;
        }
    }
    [scanDevices removeAllObjects];
    [self js:@"window.zjtLog(\"NATIVE doScan called\");"];
    [kit startScan:nil];
    [self js:@"window.zjtLog(\"SCAN start\");"];
    __weak typeof(self) wself = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(4.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        GateViewController *sself = wself;
        if (!sself) return;
        [sself->kit stopScan];
        [sself->scanDevices setArray:[sself->kit devices]];
        [sself presentPicker];
    });
}

- (void)presentPicker {
    if (scanDevices.count == 0) {
        [self js:@"window.zjtLog(\"未发现设备\");"];
        [self js:@"window.zjtDevices && window.zjtDevices([]);"];
        return;
    }
    UIAlertController *ac = [UIAlertController alertControllerWithTitle:@"选择设备"
        message:[NSString stringWithFormat:@"扫描到 %lu 台", (unsigned long)scanDevices.count]
        preferredStyle:UIAlertControllerStyleActionSheet];
    for (ZJTDeviceInfo *d in scanDevices) {
        [ac addAction:[UIAlertAction actionWithTitle:d.name ?: d.identifier
            style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            [self pickDevice:d];
        }]];
    }
    [ac addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];
    [self presentViewController:ac animated:YES completion:nil];
}

- (void)pickDevice:(ZJTDeviceInfo *)d {
    NSMutableArray *arr = [NSMutableArray array];
    for (ZJTDeviceInfo *x in scanDevices) {
        [arr addObject:@{ @"id": x.identifier ?: @"", @"name": x.name ?: @"" }];
    }
    NSData *jd = [NSJSONSerialization dataWithJSONObject:arr options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:jd encoding:NSUTF8StringEncoding];
    [self js:[NSString stringWithFormat:@"window.zjtDevices(%@);", json]];
    pendingDeviceId = d.identifier;
    [self js:@"window.zjtPicked && window.zjtPicked(true);"];
}

- (void)doConnect:(NSString *)deviceId password:(NSString *)pwd {
    ZJTDeviceInfo *target = nil;
    for (ZJTDeviceInfo *d in scanDevices) {
        if ([d.identifier isEqualToString:deviceId]) { target = d; break; }
    }
    if (!target) {
        [self js:@"window.zjtConnectFail && window.zjtConnectFail(\"设备不在列表\");"];
        return;
    }
    [kit connect:target password:pwd completion:^(BOOL ok, NSError *e) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (ok) [self js:@"window.zjtConnected && window.zjtConnected();"];
            else [self js:[NSString stringWithFormat:@"window.zjtConnectFail(%@);", jsonStr(e.localizedDescription ?: @"连接失败")]];
        });
    }];
}

- (void)doWrite:(NSString *)hex {
    NSData *data = [self hexToData:hex];
    if (!data) { [self js:@"window.zjtAck && window.zjtAck(false);"]; return; }
    [kit sendRaw:data completion:^(NSData *ack, NSError *e) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self js:[NSString stringWithFormat:@"window.zjtAck(%@);", e ? @"false" : @"true"]];
        });
    }];
}

- (NSData *)hexToData:(NSString *)hex {
    NSString *s = [hex stringByReplacingOccurrencesOfString:@" " withString:@""];
    if (s.length % 2) return nil;
    NSMutableData *d = [NSMutableData dataWithCapacity:s.length / 2];
    for (NSUInteger i = 0; i < s.length; i += 2) {
        unsigned int byte;
        [[NSScanner scannerWithString:[s substringWithRange:NSMakeRange(i, 2)]] scanHexInt:&byte];
        uint8_t b = byte;
        [d appendBytes:&b length:1];
    }
    return d;
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleLightContent;
}
@end
