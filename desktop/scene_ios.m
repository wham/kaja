//go:build ios

#import <UIKit/UIKit.h>

extern void kajaOpenURL(char *url);

// iOS 27 refuses to launch an app that hasn't adopted the scene lifecycle, and
// Wails' delegate still builds its window the way an app did before scenes. So
// the plist names this delegate, and it hands Wails' window the scene it is given
// rather than making a second one. The archive is linked with -force_load, which
// is what keeps a class only the plist names from being dropped.
@interface KajaSceneDelegate : UIResponder <UIWindowSceneDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

static void openURLs(NSSet<UIOpenURLContext *> *contexts) {
    for (UIOpenURLContext *context in contexts) {
        kajaOpenURL((char *)[[context.URL absoluteString] UTF8String]);
    }
}

@implementation KajaSceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    UIWindow *window = UIApplication.sharedApplication.delegate.window;
    window.windowScene = (UIWindowScene *)scene;
    self.window = window;
    [window makeKeyAndVisible];
    // A scene takes over the URLs the app delegate's openURL was handed, a cold
    // launch's included.
    openURLs(options.URLContexts);
}

- (void)scene:(UIScene *)scene openURLContexts:(NSSet<UIOpenURLContext *> *)contexts {
    openURLs(contexts);
}
@end
