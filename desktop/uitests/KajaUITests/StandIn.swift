import XCTest

// The person in an eval run (scripts/eval): accepts the form add_app opens, approves
// what a script holds back, and photographs the window when the harness asks. The
// runner is sandboxed, so it talks to the harness over loopback, not through files.
final class StandIn: XCTestCase {
    private var harness: URL!
    private var app: XCUIApplication!
    private var formSeenAt: Date?

    func testStandsIn() throws {
        let environment = ProcessInfo.processInfo.environment
        harness = URL(string: try XCTUnwrap(environment["KAJA_EVAL_HARNESS"]))
        // By path: every worktree that ran the eval has a copy under the same identifier,
        // and macOS answers that with whichever it likes.
        app = XCUIApplication(url: URL(fileURLWithPath: try XCTUnwrap(environment["KAJA_EVAL_APP"])))
        XCTAssertNotEqual(app.state, .notRunning, "the harness starts Kaja before this test")
        app.activate()

        // WebKit builds its accessibility tree only once something asks for it.
        let page = app.webViews.firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: 30))
        send("event", query: "name=ready")

        while app.state != .notRunning {
            guard let state = state() else { break }
            for name in state.shoot {
                shoot(name)
            }
            if state.done {
                break
            }
            answer(page, state)
            usleep(400_000)
        }
    }

    private func answer(_ page: XCUIElement, _ state: State) {
        let add = page.buttons["Add app"].firstMatch
        if add.exists {
            let seenAt = formSeenAt ?? Date()
            formSeenAt = seenAt
            if choose(page, state.choose) {
                return
            }
            if add.isEnabled {
                shoot("form")
                add.click()
                send("event", query: "name=form-saved")
                formSeenAt = nil
            } else if !fill(page, form: state.form) && Date().timeIntervalSince(seenAt) > 20 {
                shoot("form")
                page.buttons["Cancel"].firstMatch.click()
                send("event", query: "name=form-cancelled")
                formSeenAt = nil
            }
            return
        }
        formSeenAt = nil

        for title in ["Approve", "Send"] {
            let button = page.buttons[title].firstMatch
            if button.exists && button.isEnabled {
                shoot("approve")
                button.click()
                send("event", query: "name=approved")
                return
            }
        }
    }

    // Picks the first of the case's options that isn't picked yet. False when none is left.
    private func choose(_ page: XCUIElement, _ labels: [String]) -> Bool {
        for label in labels {
            let option = page.radioButtons.matching(NSPredicate(format: "title BEGINSWITH %@", label)).firstMatch
            if option.exists && (option.value as? Int ?? 0) != 1 && (option.value as? String ?? "") != "1" {
                option.click()
                return true
            }
        }
        return false
    }

    // Types the case's value into each empty field it names. False when nothing was left to type.
    private func fill(_ page: XCUIElement, form: [String: String]) -> Bool {
        for (title, value) in form {
            for field in [page.textFields[title].firstMatch, page.secureTextFields[title].firstMatch] where field.exists {
                if (field.value as? String ?? "").isEmpty {
                    field.click()
                    field.typeText(value)
                    return true
                }
            }
        }
        return false
    }

    // A screenshot is a grab of the screen where the window is, so Kaja has to be in
    // front or the picture is of whatever else is.
    private func shoot(_ name: String) {
        app.activate()
        guard app.wait(for: .runningForeground, timeout: 5) else {
            send("screenshot", query: "name=\(name)&skipped=1")
            return
        }
        send("screenshot", query: "name=\(name)", body: app.windows.firstMatch.screenshot().pngRepresentation)
    }

    private struct State: Decodable {
        let done: Bool
        let shoot: [String]
        let form: [String: String]
        let choose: [String]
    }

    private func state() -> State? {
        guard let data = request("state", query: nil, body: nil) else { return nil }
        return try? JSONDecoder().decode(State.self, from: data)
    }

    private func send(_ path: String, query: String, body: Data = Data()) {
        _ = request(path, query: query, body: body)
    }

    private func request(_ path: String, query: String?, body: Data?) -> Data? {
        var components = URLComponents(url: harness.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        components.percentEncodedQuery = query
        var request = URLRequest(url: components.url!)
        if let body {
            request.httpMethod = "POST"
            request.httpBody = body
        }
        var result: Data?
        let finished = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: request) { data, response, _ in
            if (response as? HTTPURLResponse)?.statusCode == 200 {
                result = data
            }
            finished.signal()
        }.resume()
        finished.wait()
        return result
    }
}
