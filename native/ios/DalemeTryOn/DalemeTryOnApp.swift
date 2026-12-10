import SwiftUI

@main
struct DalemeTryOnApp: App {
    var body: some Scene {
        WindowGroup {
            if ProcessInfo.processInfo.arguments.contains("--offline-ar") {
                ARCameraView(showsClose: false)
            } else {
                ContentView()
            }
        }
    }
}
