#import "GateViewController.h"
#import "ZJTKit.h"
#import <CoreBluetooth/CoreBluetooth.h>

@interface GateViewController () <UITableViewDataSource, UITableViewDelegate>
@end

@implementation GateViewController {
    ZJTKit *kit;
    UILabel *titleL;
    UILabel *statusL;
    NSMutableArray<UIButton *> *btns;
    UITableView *table;
    NSMutableArray<ZJTDeviceInfo *> *devices;
    UITextView *logView;
    NSMutableArray<NSString *> *logs;
    ZJTDeviceInfo *selected;
    NSUserDefaults *ud;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = [UIColor colorWithWhite:0.05 alpha:1];

    kit = [ZJTKit shared];
    btns = [NSMutableArray array];
    devices = [NSMutableArray array];
    logs = [NSMutableArray array];
    ud = [NSUserDefaults standardUserDefaults];

    __weak typeof(self) wself = self;
    kit.logHandler = ^(NSString *line) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GateViewController *sself = wself;
            if (!sself) return;
            [sself->logs addObject:line];
            if (sself->logs.count > 300) [sself->logs removeObjectAtIndex:0];
            sself->logView.text = [sself->logs componentsJoinedByString:@"\n"];
            [sself->logView scrollRangeToVisible:NSMakeRange(sself->logView.text.length - 1, 1)];
        });
    };
    kit.stateHandler = ^(ZJTLinkState st, NSError *e) {
        dispatch_async(dispatch_get_main_queue(), ^{
            GateViewController *sself = wself;
            if (sself) [sself refreshStatus];
        });
    };

    [self buildUI];
    [self refreshStatus];
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleLightContent;
}

- (void)buildUI {
    CGFloat w = self.view.bounds.size.width;

    titleL = [[UILabel alloc] init];
    titleL.text = @"智能道闸";
    titleL.textColor = [UIColor whiteColor];
    titleL.font = [UIFont boldSystemFontOfSize:18];
    titleL.textAlignment = NSTextAlignmentCenter;
    [self.view addSubview:titleL];

    statusL = [[UILabel alloc] init];
    statusL.textColor = [UIColor colorWithRed:0.4 green:0.8 blue:0.4 alpha:1];
    statusL.font = [UIFont systemFontOfSize:13];
    statusL.textAlignment = NSTextAlignmentCenter;
    [self.view addSubview:statusL];

    NSArray *titles = @[@"扫描", @"连接", @"开闸", @"关闸", @"触发", @"自动开闸"];
    for (int i = 0; i < titles.count; i++) {
        UIButton *b = [UIButton buttonWithType:UIButtonTypeSystem];
        [b setTitle:titles[i] forState:UIControlStateNormal];
        b.titleLabel.font = [UIFont boldSystemFontOfSize:15];
        b.titleLabel.adjustsFontSizeToFitWidth = YES;
        b.layer.cornerRadius = 9;
        b.layer.masksToBounds = YES;
        if (i == 2 || i == 3) {
            b.backgroundColor = [UIColor colorWithRed:0.86 green:0.30 blue:0.28 alpha:1];
        } else if (i == 4) {
            b.backgroundColor = [UIColor colorWithRed:0.30 green:0.55 blue:0.90 alpha:1];
        } else {
            b.backgroundColor = [UIColor colorWithRed:0.35 green:0.62 blue:0.30 alpha:1];
        }
        [b setTitleColor:[UIColor whiteColor] forState:UIControlStateNormal];
        b.tag = i;
        [b addTarget:self action:@selector(onBtn:) forControlEvents:UIControlEventTouchUpInside];
        [btns addObject:b];
        [self.view addSubview:b];
    }

    table = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
    table.dataSource = self;
    table.delegate = self;
    table.backgroundColor = [UIColor colorWithWhite:0.08 alpha:1];
    table.separatorColor = [UIColor colorWithWhite:0.2 alpha:1];
    table.rowHeight = 52;
    [self.view addSubview:table];

    logView = [[UITextView alloc] initWithFrame:CGRectZero];
    logView.backgroundColor = [UIColor colorWithWhite:0.03 alpha:1];
    logView.textColor = [UIColor colorWithRed:0.45 green:0.95 blue:0.45 alpha:1];
    logView.font = [UIFont fontWithName:@"Menlo" size:10] ?: [UIFont systemFontOfSize:10];
    logView.editable = NO;
    logView.layer.cornerRadius = 6;
    logView.layer.masksToBounds = YES;
    [self.view addSubview:logView];
}

/* 每次布局都按安全区重算，兼容刘海/灵动岛/底部指示条 */
- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];

    UIEdgeInsets safe = UIEdgeInsetsZero;
    if (@available(iOS 11.0, *)) safe = self.view.safeAreaInsets;

    CGFloat w = self.view.bounds.size.width;
    CGFloat h = self.view.bounds.size.height;
    CGFloat top = safe.top + 6;
    CGFloat bottom = h - safe.bottom;

    titleL.frame = CGRectMake(12, top, w - 24, 24);
    top += 28;

    statusL.frame = CGRectMake(12, top, w - 24, 18);
    top += 24;

    CGFloat gap = 6;
    CGFloat bw = (w - 20 - gap * 2) / 3.0;
    CGFloat bh = 48;
    for (int i = 0; i < btns.count; i++) {
        int col = i % 3, row = i / 3;
        btns[i].frame = CGRectMake(10 + col * (bw + gap),
                                   top + row * (bh + gap),
                                   bw, bh);
    }
    top += 2 * bh + gap + 10;

    CGFloat tableH = 190;
    if (top + tableH > bottom - 120) tableH = MAX(90, bottom - 120 - top);
    table.frame = CGRectMake(0, top, w, tableH);
    top += tableH + 8;

    CGFloat logH = MAX(80, bottom - top - 8);
    logView.frame = CGRectMake(8, top, w - 16, logH);
}

- (void)refreshStatus {
    if (kit.state == ZJTLinkStateReady) {
        statusL.text = [NSString stringWithFormat:@"已连接 %@", selected.name ?: @""];
        statusL.textColor = [UIColor colorWithRed:0.4 green:0.9 blue:0.5 alpha:1];
    } else if (kit.state == ZJTLinkStateScanning) {
        statusL.text = @"扫描中…";
        statusL.textColor = [UIColor colorWithRed:0.95 green:0.75 blue:0.3 alpha:1];
    } else {
        statusL.text = @"未连接";
        statusL.textColor = [UIColor colorWithWhite:0.55 alpha:1];
    }
}

- (void)onBtn:(UIButton *)b {
    switch (b.tag) {
        case 0: {
            [devices removeAllObjects];
            [table reloadData];
            [kit startScan:nil];
            [self logAdd:@"扫描开始"];
            __weak typeof(self) wself = self;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(4.0 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{
                GateViewController *sself = wself;
                if (!sself) return;
                [sself->devices setArray:[sself->kit devices]];
                [sself->table reloadData];
                [sself logAdd:[NSString stringWithFormat:@"扫描到 %lu 台", (unsigned long)sself->devices.count]];
                [sself->kit stopScan];
            });
            break;
        }
        case 1: {
            if (!selected) { [self alert:@"请先在列表点选一台设备"]; return; }
            NSString *pwd = [ud stringForKey:@"ZJTPassword"] ?: @"12345678";
            [self askPassword:pwd handler:^(NSString *p) {
                [self->kit connect:self->selected password:p completion:^(BOOL ok, NSError *e) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        [self alert:ok ? @"连接成功" : [NSString stringWithFormat:@"连接失败：%@", e.localizedDescription]];
                        if (ok) [self->ud setObject:p forKey:@"ZJTPassword"];
                        [self refreshStatus];
                    });
                }];
            }];
            break;
        }
        case 2: { [self gate:ZJTGateActionOpen name:@"开闸"]; break; }
        case 3: { [self gate:ZJTGateActionClose name:@"关闸"]; break; }
        case 4: {
            [kit triggerRecognition:^(BOOL ok, NSError *e) {
                [self logAdd:ok ? @"触发识别 ok" : @"触发识别失败"];
            }];
            break;
        }
        case 5: { [self gate:ZJTGateActionOpen name:@"自动开闸"]; break; }
    }
}

- (void)gate:(ZJTGateAction)act name:(NSString *)name {
    if (kit.state != ZJTLinkStateReady) { [self alert:@"未连接"]; return; }
    [kit gateAction:act completion:^(BOOL ok, NSError *e) {
        [self logAdd:[NSString stringWithFormat:@"%@ %@", name, ok ? @"ok" : @"fail"]];
    }];
}

- (void)askPassword:(NSString *)def handler:(void (^)(NSString *))h {
    UIAlertController *ac = [UIAlertController alertControllerWithTitle:@"连接密码"
        message:@"输入蓝牙连接密码（首次，之后记住）" preferredStyle:UIAlertControllerStyleAlert];
    [ac addTextFieldWithConfigurationHandler:^(UITextField *tf) {
        tf.text = def; tf.secureTextEntry = YES;
        tf.keyboardType = UIKeyboardTypeASCIICapable;
    }];
    [ac addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];
    [ac addAction:[UIAlertAction actionWithTitle:@"连接" style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
        h(ac.textFields.firstObject.text ?: def);
    }]];
    [self presentViewController:ac animated:YES completion:nil];
}

- (void)alert:(NSString *)msg {
    UIAlertController *ac = [UIAlertController alertControllerWithTitle:nil message:msg
        preferredStyle:UIAlertControllerStyleAlert];
    [ac addAction:[UIAlertAction actionWithTitle:@"好" style:UIAlertActionStyleDefault handler:nil]];
    [self presentViewController:ac animated:YES completion:nil];
}

- (void)logAdd:(NSString *)s {
    NSDateFormatter *df = [NSDateFormatter new];
    df.dateFormat = @"HH:mm:ss";
    NSString *line = [NSString stringWithFormat:@"[%@] %@", [df stringFromDate:[NSDate date]], s];
    [logs addObject:line];
    if (logs.count > 300) [logs removeObjectAtIndex:0];
    logView.text = [logs componentsJoinedByString:@"\n"];
    [logView scrollRangeToVisible:NSMakeRange(logView.text.length - 1, 1)];
}

#pragma mark - UITableView

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return devices.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)ip {
    UITableViewCell *c = [tableView dequeueReusableCellWithIdentifier:@"d"];
    if (!c) {
        c = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:@"d"];
        c.backgroundColor = [UIColor colorWithWhite:0.08 alpha:1];
        c.textLabel.textColor = [UIColor whiteColor];
        c.detailTextLabel.textColor = [UIColor grayColor];
    }
    ZJTDeviceInfo *d = devices[ip.row];
    c.textLabel.text = d.name;
    c.detailTextLabel.text = [NSString stringWithFormat:@"%@  rssi=%ld", d.serial ?: @"", (long)d.rssi];
    return c;
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)ip {
    selected = devices[ip.row];
    [self logAdd:[NSString stringWithFormat:@"选中 %@", selected.name]];
    [table deselectRowAtIndexPath:ip animated:YES];
}
@end
