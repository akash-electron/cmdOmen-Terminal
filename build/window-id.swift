import Foundation
import CoreGraphics

// Only inspect windows owned by the test app. Electron's media source ID can
// differ from the CoreGraphics window number required by screencapture on macOS.
guard CommandLine.arguments.count == 4,
      let pid = Int(CommandLine.arguments[1]),
      let width = Double(CommandLine.arguments[2]),
      let height = Double(CommandLine.arguments[3]),
      let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { exit(1) }

for window in windows {
    guard (window[kCGWindowOwnerPID as String] as? Int) == pid,
          (window[kCGWindowLayer as String] as? Int) == 0,
          let bounds = window[kCGWindowBounds as String] as? [String: Double],
          abs((bounds["Width"] ?? 0) - width) < 2,
          abs((bounds["Height"] ?? 0) - height) < 2,
          let id = window[kCGWindowNumber as String] as? Int else { continue }
    print(id)
    exit(0)
}
exit(1)
