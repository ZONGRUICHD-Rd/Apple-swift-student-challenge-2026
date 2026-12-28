import SwiftUI

@main struct HoldApp: App {
    @State private var game = Game()

    var body: some Scene {
        WindowGroup { ContentView(game: game) }
    }
}
