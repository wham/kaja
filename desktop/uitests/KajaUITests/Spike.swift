import XCTest

final class Spike: XCTestCase {
    // Opens the New app form in the running app, types in it and cancels. Nothing is saved.
    func testFillsTheNewAppForm() throws {
        let app = XCUIApplication(bundleIdentifier: "tools.kaja.Kaja")
        XCTAssertNotEqual(app.state, .notRunning, "Kaja has to be running already")
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))

        // WebKit builds its accessibility tree only once something asks for it.
        let page = app.webViews.firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: 10))

        let cancel = page.buttons["Cancel"].firstMatch
        if !cancel.exists {
            page.buttons["New app"].firstMatch.click()
        }
        XCTAssertTrue(cancel.waitForExistence(timeout: 5))
        defer { cancel.click() }

        page.radioButtons.matching(NSPredicate(format: "title BEGINSWITH 'OpenAPI'")).firstMatch.click()
        let field = page.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        keep(XCTAttachment(string: page.debugDescription), as: "form")
        field.click()
        field.typeText("typed by the spike")
        XCTAssertEqual(field.value as? String, "typed by the spike")
        keep(XCTAttachment(screenshot: app.windows.firstMatch.screenshot()), as: "form")

    }

    private func keep(_ attachment: XCTAttachment, as name: String) {
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
