// Loaded into Lith by tests/startup_test.py. It keeps a real Lith from ever coming to the
// front or showing a window, and prints what it would have done.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>

static void replace(Class c, const char *name, IMP with) {
  Method m = class_getInstanceMethod(c, sel_registerName(name));
  if (!m) { fprintf(stderr, "BACKGROUND no method %s\n", name); abort(); }
  method_setImplementation(m, with);
}

static void nothing(void) {}
static char visible(id self, SEL cmd) { return 1; }
static void activate(id self, SEL cmd, char others) { fprintf(stderr, "BACKGROUND activate\n"); }
static char activateOther(NSRunningApplication *self, SEL cmd, unsigned long options) {
  fprintf(stderr, "BACKGROUND activate-other %d\n", self.processIdentifier);
  return 1;
}
static char alert(void) { fprintf(stderr, "BACKGROUND alert\n"); abort(); }

static char (*setPolicy)(id, SEL, long);
static char policy(id self, SEL cmd, long wanted) {
  return setPolicy(self, cmd, NSApplicationActivationPolicyAccessory);  // No Dock icon.
}

static id forgotten(id self, SEL cmd, int pid) { return nil; }

__attribute__((constructor)) static void background(void) {
  Class window = [NSWindow class], app = [NSApplication class];
  const char *orders[] = {"makeKeyAndOrderFront:", "orderFront:", "orderFrontRegardless",
                          "orderWindow:relativeTo:", "deminiaturize:"};
  for (int i = 0; i < 5; i++) replace(window, orders[i], (IMP)nothing);
  replace(window, "isVisible", (IMP)visible);
  setPolicy = (void *)method_getImplementation(class_getInstanceMethod(app, @selector(setActivationPolicy:)));
  replace(app, "setActivationPolicy:", (IMP)policy);
  replace(app, "activateIgnoringOtherApps:", (IMP)activate);
  replace(app, "unhide:", (IMP)nothing);
  replace([NSRunningApplication class], "activateWithOptions:", (IMP)activateOther);
  // As macOS answers about an app that outlived the login session it was opened in.
  if (getenv("LITH_TEST_FORGOTTEN"))
    replace(object_getClass([NSRunningApplication class]), "runningApplicationWithProcessIdentifier:", (IMP)forgotten);
  replace([NSAlert class], "runModal", (IMP)alert);
}
