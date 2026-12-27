import XCTest

/// The sending state machine (docs/sending.md) against the dev server: `ios/scripts/devserver.sh start` runs the
/// dev/echo model on port 7979, whose `$ <command>` messages run bash, so `$ sleep N` keeps the agent working for N
/// seconds. `ios/scripts/sending-tests.sh [test ...]` runs these and stops and starts the server when a test asks;
/// screenshots go to /tmp/tau-ui.
/// The dev server: TAU_DEV_SERVER, which ios/scripts/uitests.sh gives each simulator its own of.
let devServer = ProcessInfo.processInfo.environment["TAU_DEV_SERVER"] ?? "ws://127.0.0.1:7979"
/// The tokens of this Mac's tau server (port 7878) and of a second server, which the test scripts read (`TAU_TOKEN`;
/// `TAU_SERVER2_URL` and `TAU_SERVER2_TOKEN`, from ios/Config/Local.env): as launch arguments, none when unset.
/// Quoted: the argument domain reads a value as a property list, and one starting with "-" as the next argument's name.
let mainServerToken = ProcessInfo.processInfo.environment["TAU_TOKEN"].flatMap { $0.isEmpty ? nil : ["-server.token", "\"\($0)\""] } ?? []
/// The second server, for the tests of several servers; they are skipped without one.
let secondServer: [String] = ProcessInfo.processInfo.environment["TAU_SERVER2_URL"].flatMap { $0.isEmpty ? nil : ["-server2.url", $0] + (ProcessInfo.processInfo.environment["TAU_SERVER2_TOKEN"].flatMap { $0.isEmpty ? nil : ["-server2.token", "\"\($0)\""] } ?? []) } ?? []
/// This Mac's name, as the main server's Browse row shows it.
let mainServerHostname = ProcessInfo.processInfo.environment["TAU_HOSTNAME"] ?? ""

final class SendingUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        continueAfterFailure = true
        try? FileManager.default.createDirectory(atPath: uiDirectory, withIntermediateDirectories: true)
    }

    private func launch(_ arguments: [String], server: String = devServer) {
        self.app = XCUIApplication()
        self.app.launchArguments = ["-server.url", server, "-wrapCode", "YES", "-uiTesting", "YES"] + (arguments.contains("-theme") ? [] : ["-theme", "dark"]) + (server == mainServer ? mainServerToken : []) + arguments
        self.app.launch()
        self.waitForLaunch(arguments)
    }

    /// Until what the launch opens is there: a chat's transcript, or the list.
    private func waitForLaunch(_ arguments: [String]) {
        if arguments.contains(where: { ["-openChat", "-newChat", "-sendTo", "-pushChat"].contains($0) }) {
            self.app.waitForChat()
        }
        settle()
    }

    private func shot(_ name: String) {
        let data = XCUIScreen.main.screenshot().pngRepresentation
        try? data.write(to: URL(fileURLWithPath: "\(uiDirectory)/\(name).png"))
    }

    /// The chat's menu, from the bar's ⋯ (the bar's buttons are out of XCUITest's reach, as the list's compose is).
    private func openChatMenu() {
        self.point(0.905, 0.097).tap()
    }

    private func point(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        return self.app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y))
    }

    private func type(_ text: String) {
        self.app.typeText(text)
    }

    private func send() {
        self.app.buttons["send"].firstMatch.tap()
    }

    /// A long press on the user's message with this text, wherever the transcript put it.
    private func pressMessage(_ text: String) {
        let bubble = self.app.descendants(matching: .any).matching(identifier: "userMessage").matching(NSPredicate(format: "label == %@", text)).firstMatch
        _ = bubble.waitForExistence(timeout: 5.0)
        // The row spans the screen; the bubble is at its right.
        bubble.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).press(forDuration: 1.0)
    }

    private func focusInput() {
        self.point(0.5, 0.955).tap()
        self.app.waitForKeyboard()
    }

    /// A new chat with the agent working for `seconds`.
    private func startWorking(_ seconds: Int) {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("$ sleep \(seconds)")
        self.send()
        self.app.waitForBusy()
        settle()
    }

    /// The accessory panel sits above the text view inside the field's glass; XCUITest misplaces the labels in there,
    /// so taps go by the text view's frame.
    private func tapAccessory() {
        let field = self.app.textViews.firstMatch.frame
        self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.0, dy: 0.0)).withOffset(CGVector(dx: field.minX + 60.0, dy: field.minY - 26.0)).tap()
    }

    private func tapAccessoryClose() {
        let field = self.app.textViews.firstMatch.frame
        self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.0, dy: 0.0)).withOffset(CGVector(dx: field.maxX - 22.0, dy: field.minY - 26.0)).tap()
    }

    /// Ask ios/scripts/sending-tests.sh to stop, start or wipe the dev server, and wait until it has.
    private func server(_ action: String) {
        if action == "stop" {
            // A test that fails while the server is down must not leave it down for the next.
            self.addTeardownBlock { [weak self] in
                self?.server("start")
            }
        }
        let done = "\(uiDirectory)/server-\(action)ed"
        try? FileManager.default.removeItem(atPath: done)
        FileManager.default.createFile(atPath: "\(uiDirectory)/server-\(action)", contents: nil)
        // Starting it waits for its port, which on a loaded Mac takes a while.
        _ = waitUntil(30.0) { FileManager.default.fileExists(atPath: done) }
        XCTAssertTrue(FileManager.default.fileExists(atPath: done), "the runner did not \(action) the server")
    }

    private var accessoryText: String {
        return self.app.staticTexts["accessoryText"].firstMatch.label
    }

    /// Steer while the agent works: the panel shows it with a check; it lands after the tool, and the answer follows.
    func testSteerLifecycle() {
        // Long enough to still work once the steer is typed on a loaded Mac, where typing alone takes seconds.
        self.startWorking(12)
        self.shot("steer-0-running")
        self.type("first steer")
        self.send()
        // The panel when it is there, not after a guessed time.
        let title = self.app.staticTexts["accessoryTitle"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5), "the queue panel")
        self.shot("steer-1-queued")
        XCTAssertEqual(title.label, "Steer")
        XCTAssertEqual(self.accessoryText, "first steer")
        self.app.waitForIdle(timeout: 30)
        settle()
        self.shot("steer-2-delivered")
    }

    /// Long press Send: Send as Follow-up; two queued messages split the panel's line; the menu lists both.
    func testFollowUpAndQueueMenu() {
        self.startWorking(20)
        self.type("steer it")
        self.send()
        usleep(500_000)
        self.type("after that")
        self.app.buttons["send"].firstMatch.press(forDuration: 0.6)
        usleep(700_000)
        self.shot("follow-0-send-menu")
        self.app.descendants(matching: .any)["Send as Follow-up"].firstMatch.tap()
        usleep(800_000)
        self.shot("follow-1-two-queued")
        self.tapAccessory()
        usleep(800_000)
        self.shot("follow-2-queue-menu")
        // The second one's actions.
        self.app.descendants(matching: .any)["after that"].firstMatch.tap()
        usleep(700_000)
        self.shot("follow-3-actions")
        self.point(0.5, 0.2).tap()
        self.app.waitForIdle(timeout: 45)
        settle()
        self.shot("follow-4-done")
    }

    /// The panel's close button withdraws the message: it never reaches the agent.
    func testWithdraw() {
        self.startWorking(14)
        self.type("never mind")
        self.send()
        usleep(800_000)
        self.tapAccessoryClose()
        usleep(600_000)
        self.shot("withdraw-0-closed")
        self.app.waitForIdle(timeout: 30)
        settle()
        self.shot("withdraw-1-after-run")
    }

    /// Stop: the run ends and the queued messages come back to the field, in order.
    func testStopRestoresQueue() {
        self.startWorking(20)
        self.type("one")
        self.send()
        usleep(400_000)
        self.type("two")
        self.send()
        usleep(800_000)
        self.shot("stop-0-queued")
        self.app.buttons["stop"].firstMatch.tap()
        settle()
        self.shot("stop-1-restored")
        let field = self.app.textViews.firstMatch.value as? String ?? ""
        XCTAssertEqual(field, "one\n\ntwo")
    }

    /// A lifted answer: how fast the model answered joins "worked for" on the footer's one line, the date beside the time.
    func testAnswerSpeedLifted() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("$ sleep 2 && echo done")
        self.send()
        self.app.waitForBusy()
        XCTAssertTrue(self.app.waitForIdle(timeout: 20))
        settle()
        self.shot("speed-0-footer")
        let answer = self.app.descendants(matching: .any).matching(identifier: "assistantMessage").allElementsBoundByIndex.last!
        answer.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5)).press(forDuration: 1.0)
        settle()
        self.shot("speed-1-lifted")
    }

    /// A subagent's report waiting for the chat's step stays queued through Stop, as its answer, not back in the field.
    func testStopKeepsSubagentReport() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("& slow: $ sleep 3 && echo finished")
        self.send()
        sleep(2)
        self.type("$ sleep 15")
        self.send()
        // The answer comes while the chat runs its command: its report waits in the queue.
        let report = self.app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'slow answered'")).firstMatch
        XCTAssertTrue(report.waitForExistence(timeout: 15), "the report in the queue")
        self.shot("report-0-queued")
        self.app.buttons["stop"].firstMatch.tap()
        settle()
        self.shot("report-1-stopped")
        let kept = self.app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'slow answered'")).firstMatch
        XCTAssertTrue(kept.exists && kept.isHittable, "still queued after Stop")
        let field = self.app.textViews.firstMatch.value as? String ?? ""
        XCTAssertFalse(field.contains("subagent"), field)
        self.tapAccessory()
        settle()
        self.shot("report-2-menu")
        XCTAssertFalse(self.app.descendants(matching: .any)["Edit"].firstMatch.exists, "no Edit for a report")
    }

    /// Send Now on a queued message: the run stops and the message goes at once; the other returns to the field.
    func testSendNow() {
        self.startWorking(20)
        self.type("later one")
        self.send()
        usleep(400_000)
        self.type("urgent")
        self.send()
        usleep(800_000)
        self.tapAccessory()
        // The queue's menu and its items when they are there: on a loaded Mac, later than a guessed wait.
        let urgent = self.app.descendants(matching: .any)["urgent"].firstMatch
        XCTAssertTrue(urgent.waitForExistence(timeout: 5), "the queue's menu")
        urgent.tap()
        let sendNow = self.app.descendants(matching: .any)["Send Now"].firstMatch
        XCTAssertTrue(sendNow.waitForExistence(timeout: 5), "its actions")
        sendNow.tap()
        self.app.waitForIdle()
        settle()
        self.shot("sendnow-0")
        let field = self.app.textViews.firstMatch.value as? String ?? ""
        XCTAssertEqual(field, "later one")
    }

    /// Edit takes a queued message back into the field.
    func testEditQueued() {
        self.startWorking(20)
        self.type("fix the typo")
        self.send()
        usleep(800_000)
        self.tapAccessory()
        usleep(800_000)
        self.shot("edit-0-menu")
        self.app.descendants(matching: .any)["Edit"].firstMatch.tap()
        usleep(800_000)
        self.shot("edit-1-back")
        let field = self.app.textViews.firstMatch.value as? String ?? ""
        XCTAssertEqual(field, "fix the typo")
    }

    /// The Accounts tab (docs/accounts.md), on the dev server's Dev Account provider, whose sign-in shows a device code
    /// and completes on its own: the code screen, the account in use with its usage, a second account put in use, the
    /// first switched back to, an API key, signing out.
    func testAccounts() {
        self.launch(["-tab", "accounts"])
        self.server("wipe")
        sleep(3)
        self.shot("accounts-0-empty")
        let any = self.app.descendants(matching: .any)
        XCTAssertTrue(any["Add Account"].firstMatch.waitForExistence(timeout: 10), "an empty server offers Add Account")
        any["Add Account"].firstMatch.tap()
        settle()
        self.shot("accounts-1-add")
        // Sign In lists it first; the API key section has it again.
        any.matching(NSPredicate(format: "identifier == 'Dev Account'")).firstMatch.tap()
        XCTAssertTrue(any["loginCode"].firstMatch.waitForExistence(timeout: 10), "the device code shows")
        XCTAssertEqual(any["loginCode"].firstMatch.label, "DEVC-0DE1")
        self.shot("accounts-2-code")
        let first = any.matching(NSPredicate(format: "identifier == 'account' AND label == 'dev1@example.com'")).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 15), "signed in, back on the accounts")
        XCTAssertFalse((first.value as? String ?? "").contains("in use"), "the provider's only account says nothing of being in use")
        sleep(2)
        self.shot("accounts-3-added")
        first.tap()
        settle()
        XCTAssertTrue(any["usageWindow"].firstMatch.waitForExistence(timeout: 10), "its usage, a bar for each limit")
        XCTAssertTrue(any["5-Hour Limit"].firstMatch.exists, "the server's titles")
        XCTAssertTrue(any["Extra Usage"].firstMatch.exists, "extra usage beyond the plan, so named")
        self.shot("accounts-4-detail")
        self.point(0.09, 0.098).tap()
        settle()

        // A second: in use now, the first not.
        any["Add Account"].firstMatch.tap()
        settle()
        any.matching(NSPredicate(format: "identifier == 'Dev Account'")).firstMatch.tap()
        let second = any.matching(NSPredicate(format: "identifier == 'account' AND label == 'dev2@example.com'")).firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: 15))
        XCTAssertTrue((second.value as? String ?? "").contains("in use"), second.debugDescription)
        XCTAssertFalse((first.value as? String ?? "").contains("in use"), "one in use at a time")
        self.shot("accounts-5-two")
        first.tap()
        settle()
        any["Use This Account"].firstMatch.tap()
        sleep(1)
        self.shot("accounts-6-switched")
        XCTAssertFalse(any["Use This Account"].firstMatch.exists, "the one shown is in use")
        self.point(0.09, 0.098).tap()
        settle()
        XCTAssertTrue((first.value as? String ?? "").contains("in use"))

        // An API key: asked as a secret, shown by its last four characters.
        any["Add Account"].firstMatch.tap()
        settle()
        // Down the list, in the API keys.
        let keyRow = any.matching(NSPredicate(format: "identifier == 'Dev Account' AND value == 'Dev API key'")).firstMatch
        for _ in 0 ..< 8 where !(keyRow.exists && keyRow.isHittable) {
            self.app.swipeUp()
        }
        keyRow.tap()
        XCTAssertTrue(any["Key"].firstMatch.waitForExistence(timeout: 10), "the key's field")
        self.app.waitForKeyboard()
        self.type("sk-dev-4321")
        self.shot("accounts-7-key")
        any["Continue"].firstMatch.tap()
        let key = any.matching(NSPredicate(format: "identifier == 'account' AND label == 'Key ending 4321'")).firstMatch
        XCTAssertTrue(key.waitForExistence(timeout: 15), "the key's account")
        XCTAssertTrue((key.value as? String ?? "").contains("in use"), "a new account is put in use")

        // Its limits, as an OpenRouter key's: titled once, in money, saying nothing of resetting, and its balance a limit
        // of its own, not extra usage.
        key.tap()
        settle()
        let keyLimit = any.matching(NSPredicate(format: "identifier == 'usageWindow' AND label == 'Key Limit'")).firstMatch
        XCTAssertTrue(keyLimit.waitForExistence(timeout: 10), "the key's limit")
        XCTAssertTrue((keyLimit.value as? String ?? "").contains("$9.63 of $12.00 spent"), keyLimit.debugDescription)
        XCTAssertFalse((keyLimit.value as? String ?? "").contains("Resets"), "it never resets")
        let credits = any.matching(NSPredicate(format: "identifier == 'usageWindow' AND label == 'Credits'")).firstMatch
        XCTAssertTrue((credits.value as? String ?? "").contains("$4.77 of $103.00 left"), credits.debugDescription)
        XCTAssertFalse(any["Extra Usage"].firstMatch.exists)
        self.shot("accounts-7-key-usage")

        // Signing out of the one in use goes back to the one in use before.
        any["Sign Out"].firstMatch.tap()
        settle()
        self.shot("accounts-8-signout")
        // The action sheet's Sign Out, out of XCUITest's reach.
        self.point(0.5, 0.873).tap()
        settle()
        XCTAssertFalse(key.waitForExistence(timeout: 2))
        XCTAssertTrue((first.value as? String ?? "").contains("in use"), "the one in use before")
        self.shot("accounts-9-after")
    }

    /// A provider from outside tau (the dev server's --provider, server/test/fixtures/gateway-provider.ts): its key's
    /// usage, a budget with a limit and the month's spend without one, in the list and on the account's page.
    func testAccountsSpend() {
        self.launch(["-tab", "accounts"])
        self.server("wipe")
        sleep(3)
        let any = self.app.descendants(matching: .any)
        XCTAssertTrue(any["Add Account"].firstMatch.waitForExistence(timeout: 10))
        any["Add Account"].firstMatch.tap()
        settle()
        let keyRow = any.matching(NSPredicate(format: "identifier == 'Fixture Gateway'")).firstMatch
        for _ in 0 ..< 8 where !(keyRow.exists && keyRow.isHittable) {
            self.app.swipeUp()
        }
        keyRow.tap()
        XCTAssertTrue(any["Key"].firstMatch.waitForExistence(timeout: 10), "the key's field")
        self.app.waitForKeyboard()
        self.type("gw-ui")
        any["Continue"].firstMatch.tap()
        let account = any.matching(NSPredicate(format: "identifier == 'account' AND value BEGINSWITH 'Fixture Gateway API key'")).firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 15), "the key's account")
        let listed = NSPredicate(format: "value CONTAINS 'Month $2,383.76'")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: listed, object: account)], timeout: 15), .completed, account.debugDescription)
        XCTAssertTrue((account.value as? String ?? "").contains("Budget 25%"), account.debugDescription)
        self.shot("accounts-spend-list")
        account.tap()
        settle()
        let month = any.matching(NSPredicate(format: "identifier == 'usageWindow' AND label == 'This Month'")).firstMatch
        XCTAssertTrue(month.waitForExistence(timeout: 10), "the month's spend")
        let value = month.value as? String ?? ""
        XCTAssertTrue(value.hasPrefix("$2,383.76 spent"), value)
        XCTAssertFalse(value.contains("%"), "no percent")
        let budget = any.matching(NSPredicate(format: "identifier == 'usageWindow' AND label == 'Monthly Budget'")).firstMatch
        XCTAssertTrue((budget.value as? String ?? "").hasPrefix("25%, $25.00 of $100.00 spent"), budget.debugDescription)
        self.shot("accounts-spend-detail")
    }

    /// Two servers: the chat list's folder tabs over the accounts, one list a server, a swipe between them as between
    /// folders, a tab tapped going to its server.
    func testAccountsServers() {
        let url = ProcessInfo.processInfo.environment["TAU_CACHE_SERVER"] ?? "ws://127.0.0.1:7982"
        self.launch(["-tab", "accounts", "-server2.url", url])
        self.server("wipe")
        let any = self.app.descendants(matching: .any)
        let add = any.matching(identifier: "Add Account")
        XCTAssertTrue(add.firstMatch.waitForExistence(timeout: 10))
        // The one picked last may be the second: back to the first.
        self.app.swipeRight()
        settle()
        add.firstMatch.tap()
        settle()
        any.matching(NSPredicate(format: "identifier == 'Dev Account'")).firstMatch.tap()
        let first = any.matching(NSPredicate(format: "identifier == 'account' AND label == 'dev1@example.com'")).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 15), "signed in on the first server")
        sleep(1)
        XCTAssertTrue(first.isHittable)
        self.shot("accounts-servers-0-first")
        self.app.swipeLeft()
        settle()
        XCTAssertFalse(first.isHittable, "the second server's list, the first's gone left")
        self.shot("accounts-servers-1-second")
        self.app.swipeRight()
        settle()
        XCTAssertTrue(first.isHittable, "the first again")
        // The second tab, right of the first under the title (the tabs are not in the accessibility tree); two share the width.
        self.point(0.75, 0.158).tap()
        settle()
        XCTAssertFalse(first.isHittable, "the second's tab tapped")
        self.shot("accounts-servers-2-tapped")
        self.point(0.25, 0.158).tap()
        settle()
        XCTAssertTrue(first.isHittable)
    }

    /// An answer the provider refused for the account (`!fatal`: 401, invalid x-api-key): its card has Accounts beside
    /// Retry, which opens the accounts over the chat.
    func testAccountsFromError() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!fatal broken")
        self.send()
        self.app.waitForIdle()
        settle()
        let card = self.app.descendants(matching: .any).matching(identifier: "modelError").firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5.0))
        XCTAssertEqual(card.value as? String, "retry, accounts")
        self.shot("accounts-error-0-card")
        let frame = card.frame
        self.app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.minX + frame.width / 4.0, dy: frame.maxY - 20.0)).tap()
        settle()
        XCTAssertTrue(self.app.descendants(matching: .any)["Add Account"].firstMatch.waitForExistence(timeout: 5.0), "the accounts, over the chat")
        self.shot("accounts-error-1-accounts")
    }

    /// Idle: a message shows at once with the clock, then two checks.
    func testIdleSend() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("hello")
        self.send()
        usleep(150_000)
        self.shot("idle-0-sending")
        self.app.waitForIdle()
        settle()
        self.shot("idle-1-answered")
    }

    /// Offline: the clock stays and nothing fails; back online, the message goes, in order after the one before it.
    func testOfflineThenOnline() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("before")
        self.send()
        self.app.waitForIdle()
        settle()
        self.server("stop")
        sleep(1)
        self.type("while offline")
        self.send()
        usleep(500_000)
        self.type("and another")
        self.send()
        sleep(4)
        self.shot("offline-0-clock")
        // The list shows the message on its way, with the clock.
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("offline-1-list")
        self.server("start")
        sleep(8)
        self.shot("offline-2-list-delivered")
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.shot("offline-3-delivered")
    }

    /// The app killed with a message on its way: relaunched, the message is still there and goes.
    func testKilledWhileOffline() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("first")
        self.send()
        self.app.waitForIdle()
        settle()
        self.server("stop")
        sleep(1)
        self.type("survives a kill")
        self.send()
        sleep(2)
        self.shot("kill-0-clock")
        self.app.terminate()
        self.server("start")
        self.app = XCUIApplication()
        self.app.launchArguments = ["-server.url", devServer, "-theme", "dark", "-uiTesting", "YES"]
        self.app.launch()
        sleep(3)
        self.shot("kill-1-list")
        // The newest chat is first.
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        self.app.waitForIdle(timeout: 20)
        settle()
        self.shot("kill-2-delivered")
    }

    /// The server lost the conversation (a fresh database): the message is refused for good and turns red; Delete
    /// drops it.
    func testRefused() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("first")
        self.send()
        self.app.waitForIdle()
        settle()
        self.server("wipe")
        sleep(3)
        self.type("into the void")
        self.send()
        self.app.waitForIdle()
        settle()
        self.shot("refused-0-red")
        let field = self.app.textViews.firstMatch.frame
        // The red badge sits at the bubble's bottom right, 24 pt in from the edge.
        self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.0, dy: 0.0)).withOffset(CGVector(dx: self.app.windows.firstMatch.frame.width - 14.0, dy: field.minY - 20.0)).tap()
        usleep(900_000)
        self.shot("refused-1-menu")
    }

    /// Back from a chat to the list: the tab bar comes back whole.
    func testTabBarAfterChat() {
        self.launch([])
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("tabbar-after-chat")
        self.launch(["-openChat", "1"])
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("tabbar-after-openchat")
        // With the keyboard up in the chat.
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.focusInput()
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("tabbar-after-keyboard")
        self.launch(["-newChat", "YES"])
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("tabbar-after-newchat")
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("tab bar")
        self.send()
        self.app.waitForIdle()
        settle()
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("tabbar-after-newchat-sent")
        // After the title menu.
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.openChatMenu()
        settle()
        self.point(0.5, 0.9).tap()
        settle()
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("tabbar-after-menu")
        // After the rename alert.
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Rename"].firstMatch.tap()
        settle()
        self.app.buttons["Cancel"].firstMatch.tap()
        settle()
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("tabbar-after-alert")
    }

    /// Send as Steer on a follow-up: it is queued again as a steer, and the panel says so.
    func testMoveToSteer() {
        self.startWorking(20)
        self.type("later")
        self.app.buttons["send"].firstMatch.press(forDuration: 0.6)
        usleep(700_000)
        self.app.descendants(matching: .any)["Send as Follow-up"].firstMatch.tap()
        usleep(900_000)
        self.shot("move-0-follow-up")
        self.tapAccessory()
        usleep(800_000)
        self.app.descendants(matching: .any)["Send as Steer"].firstMatch.tap()
        usleep(1_200_000)
        self.shot("move-1-steer")
    }

    /// Offline, a message with the clock can be deleted; back online, nothing of it arrives.
    func testDeleteWhileOffline() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("first")
        self.send()
        self.app.waitForIdle()
        settle()
        self.server("stop")
        sleep(1)
        self.type("drop me")
        self.send()
        sleep(2)
        self.shot("delete-0-clock")
        let field = self.app.textViews.firstMatch.frame
        self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.0, dy: 0.0)).withOffset(CGVector(dx: self.app.windows.firstMatch.frame.width - 60.0, dy: field.minY - 30.0)).press(forDuration: 0.8)
        usleep(900_000)
        self.shot("delete-1-menu")
        self.app.descendants(matching: .any)["Delete"].firstMatch.tap()
        usleep(800_000)
        self.shot("delete-2-gone")
        self.server("start")
        sleep(6)
        self.shot("delete-3-online")
    }

    /// The connection's state in the chat's subtitle, as Telegram's: "connecting...", "updating...", then back.
    func testConnectionTitle() {
        self.launch([])
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.server("stop")
        sleep(3)
        self.shot("conn-0-connecting")
        self.server("start")
        sleep(5)
        self.shot("conn-1-online")
        self.point(0.1, 0.08).tap()
        settle()
        self.server("stop")
        sleep(3)
        self.shot("conn-2-list")
        self.server("start")
        sleep(5)
    }

    /// Picking a model from the title menu changes the chat's model: the pill and the picker's checkmark follow.
    func testPickModel() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("hello")
        self.send()
        self.app.waitForIdle()
        settle()
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Model"].firstMatch.tap()
        settle()
        self.point(0.5, 0.176).tap()
        self.app.typeText("haiku 4.5")
        settle()
        self.shot("pick-0-search")
        self.point(0.5, 0.25).tap()
        usleep(1_500_000)
        self.shot("pick-1-chosen")
        self.openChatMenu()
        settle()
        self.shot("pick-2-menu")
        self.app.descendants(matching: .any)["Model"].firstMatch.tap()
        settle()
        self.shot("pick-3-picker")
    }

    private func pickModel(_ query: String) {
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Model"].firstMatch.tap()
        settle()
        self.point(0.5, 0.176).tap()
        self.app.typeText(query)
        settle()
        self.point(0.5, 0.25).tap()
    }

    /// A model picked in a new chat before its first message is the one the chat is created with.
    func testDraftModel() {
        self.launch(["-newChat", "YES"])
        settle()
        self.pickModel("haiku 4.5")
        usleep(600_000)
        self.shot("draft-0-toast")
        sleep(2)
        self.shot("draft-1-pill")
        self.focusInput()
        self.type("hi")
        self.send()
        self.app.waitForIdle()
        settle()
        self.shot("draft-2-sent")
    }

    /// The default model is for new chats: an existing chat keeps its own.
    func testDefaultModelKeepsChats() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("on echo")
        self.send()
        self.app.waitForIdle()
        settle()
        self.launch(["-tab", "settings"])
        settle()
        self.app.descendants(matching: .any)["Servers"].firstMatch.tap()
        settle()
        self.point(0.5, 0.28).tap()
        settle()
        self.app.descendants(matching: .any)["Default Model"].firstMatch.tap()
        settle()
        self.point(0.5, 0.176).tap()
        self.app.typeText("haiku 4.5")
        settle()
        self.point(0.5, 0.25).tap()
        settle()
        self.shot("default-0-settings")
        self.launch([])
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.shot("default-1-existing")
        self.launch(["-newChat", "YES"])
        settle()
        self.shot("default-2-new")
        // Back to the echo model, which the other tests expect.
        self.launch(["-tab", "settings"])
        settle()
        self.app.descendants(matching: .any)["Servers"].firstMatch.tap()
        settle()
        self.point(0.5, 0.28).tap()
        settle()
        self.app.descendants(matching: .any)["Default Model"].firstMatch.tap()
        settle()
        self.point(0.5, 0.176).tap()
        self.app.typeText("echo")
        settle()
        self.point(0.5, 0.25).tap()
        settle()
    }

    /// What is written and not sent survives the app being killed, with an edit in progress beside it, as Telegram
    /// keeps a chat's input state; the list shows Telegram's "Draft:".
    func testDraftsSurviveRestart() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("first")
        self.send()
        self.app.waitForIdle()
        settle()
        self.type("half written")
        settle()
        self.launch([])
        self.shot("drafts-0-list")
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.shot("drafts-1-restored")
        // Edit the sent message, then kill the app mid-edit.
        self.pressMessage("first")
        settle()
        self.shot("drafts-2-menu")
        self.app.descendants(matching: .any)["Edit"].firstMatch.tap()
        settle()
        self.type(" edited")
        settle()
        self.shot("drafts-3-editing")
        self.launch([])
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.shot("drafts-4-edit-restored")
        // Cancelling the edit brings back what was being written.
        let field = self.app.textViews.firstMatch.frame
        self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.0, dy: 0.0)).withOffset(CGVector(dx: field.maxX - 20.0, dy: field.minY - 26.0)).tap()
        settle()
        self.shot("drafts-5-cancelled")
    }

    /// An edit made offline is kept like a message: the chat shows its fork with the clock, and it goes out once the
    /// server is back.
    func testEditOffline() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("one")
        self.send()
        self.app.waitForIdle()
        settle()
        self.type("two")
        self.send()
        self.app.waitForIdle()
        settle()
        self.server("stop")
        self.launch([])
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.shot("editoff-0")
        // The second message.
        self.pressMessage("two")
        settle()
        self.shot("editoff-1-menu")
        self.app.descendants(matching: .any)["Edit"].firstMatch.tap()
        settle()
        self.type(" b")
        self.send()
        sleep(2)
        // In this chat, with the clock: the edited message and its answer are gone at once.
        self.shot("editoff-2-offline")
        XCTAssertFalse(self.userMessage("two").exists, "the edited message goes while the edit waits")
        XCTAssertTrue(self.userMessage("two b").exists, "the edit shows with the clock")
        self.server("start")
        XCTAssertTrue(self.answer(to: "two b").waitForExistence(timeout: 30), "the edit is answered once the server is back")
        self.app.waitForIdle(timeout: 30)
        settle()
        self.shot("editoff-3-online")
        XCTAssertFalse(self.userMessage("two").exists, "the server hid the earlier version")
    }

    /// A message queued when the app went away, and placed so long ago that the subscribe's page starts after it, is in
    /// the history above, not at the bottom under everything said since.
    func testPlacedBeforeGap() throws {
        let server = try DevServerClient(url: devServer)
        let id = try server.create("Gap")
        self.launch(["-openChat", "\(id)"])
        self.focusInput()
        self.type("$ sleep 15")
        self.send()
        self.app.waitForBusy()
        self.type("left behind")
        self.send()
        XCTAssertTrue(self.app.staticTexts["accessoryTitle"].firstMatch.waitForExistence(timeout: 5), "queued")
        settle()
        self.app.terminate()
        // Four entries each: more than the hundred a subscribe brings and the hundred the app may load before them by
        // itself.
        for _ in 1 ... 65 {
            _ = try server.submit(id, "$ true")
        }
        _ = try server.submit(id, "caught up")
        XCTAssertTrue(waitUntil(120) { (try? server.lastText(id))?.contains("You said: caught up") == true }, "the server is done")
        self.launch(["-openChat", "\(id)"])
        XCTAssertTrue(self.answer(to: "caught up").waitForExistence(timeout: 15))
        // The end of the list follows what is sent.
        self.focusInput()
        self.type("back again")
        self.send()
        XCTAssertTrue(self.answer(to: "back again").waitForExistence(timeout: 15))
        self.app.waitForIdle()
        self.app.swipeUp()
        settle()
        self.shot("gap-0-reopened")
        XCTAssertFalse(self.userMessage("left behind").exists, "an old message at the bottom")
    }

    /// An edit changes this chat (docs/edits-and-forks.md): the message says edited, and Versions in its menu shows the
    /// earlier version back, its answer with it, and the later one again.
    func testEditVersions() {
        self.twoMessages("ver one", "ver two")
        self.pressMessage("ver two")
        settle()
        self.app.descendants(matching: .any)["Edit"].firstMatch.tap()
        settle()
        self.type(" b")
        self.send()
        XCTAssertTrue(self.answer(to: "ver two b").waitForExistence(timeout: 20), "the edit is answered")
        self.app.waitForIdle()
        settle()
        self.shot("versions-0-edited")
        XCTAssertFalse(self.userMessage("ver two").exists, "the earlier version is hidden")
        XCTAssertTrue(self.answer(to: "ver two b").label.contains("(turn 2)"), "the model read the chat without the earlier version")
        self.pressMessage("ver two b")
        settle()
        let versions = self.app.descendants(matching: .any)["Versions"].firstMatch
        XCTAssertTrue(versions.waitForExistence(timeout: 3), "an edited message offers its versions")
        versions.tap()
        settle()
        self.shot("versions-1-menu")
        self.app.descendants(matching: .any).matching(NSPredicate(format: "label == 'ver two'")).firstMatch.tap()
        XCTAssertTrue(self.userMessage("ver two").waitForExistence(timeout: 10), "the earlier version shows again")
        settle()
        self.shot("versions-2-switched")
        XCTAssertFalse(self.userMessage("ver two b").exists)
        XCTAssertTrue(self.answer(to: "ver two").exists, "with its answer")
        // Going on from it: the model reads the earlier version.
        self.focusInput()
        self.type("ver three")
        self.send()
        XCTAssertTrue(self.answer(to: "ver three").waitForExistence(timeout: 20))
        XCTAssertTrue(self.answer(to: "ver three").label.contains("(turn 3)"), self.answer(to: "ver three").label)
    }

    /// The answer to `text`, which the dev model's echo ends with the model and thinking level that answered.
    private func answer(to text: String) -> XCUIElement {
        return self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'assistantMessage' AND label BEGINSWITH %@", "You said: \(text)\n")).firstMatch
    }

    private func pickThinking(_ level: String) {
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Thinking"].firstMatch.tap()
        settle()
        self.app.descendants(matching: .any)[level].firstMatch.tap()
    }

    /// The chat menu's Model and Thinking rows, as the chat shows them, then the menu closed.
    private func assertMenuShows(model: String, thinking: String, _ message: String) {
        self.openChatMenu()
        settle()
        let any = self.app.descendants(matching: .any)
        let modelRow = any.matching(NSPredicate(format: "label == 'Model'")).firstMatch
        XCTAssertTrue(modelRow.waitForExistence(timeout: 3), "the menu: \(message)")
        XCTAssertEqual(modelRow.value as? String, model, "the menu's model: \(message)")
        XCTAssertEqual(any.matching(NSPredicate(format: "label == 'Thinking'")).firstMatch.value as? String, thinking, "the menu's thinking: \(message)")
    }

    /// Two messages to the echo model, its second ready to edit.
    private func twoMessages(_ first: String, _ second: String) {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type(first)
        self.send()
        self.app.waitForIdle()
        settle()
        self.type(second)
        self.send()
        self.app.waitForIdle()
        settle()
        XCTAssertTrue(self.answer(to: second).label.contains("as dev/echo, thinking off"), "the original answers with dev/echo")
    }

    /// The model and thinking level the chat shows are the ones that answer: an edit after switching both is answered
    /// with them, not with the ones the chat had before the edited message.
    func testEditAnswersWithPickedModel() {
        self.twoMessages("model one", "model two")
        self.pickModel("parrot")
        settle()
        self.pickThinking("High")
        settle()
        self.shot("editmodel-0-switched")
        self.pressMessage("model two")
        settle()
        self.app.descendants(matching: .any)["Edit"].firstMatch.tap()
        settle()
        self.type(" b")
        self.send()
        let answer = self.answer(to: "model two b")
        XCTAssertTrue(answer.waitForExistence(timeout: 20), "the edit is answered")
        self.app.waitForIdle()
        settle()
        self.shot("editmodel-1-answered")
        XCTAssertTrue(answer.label.contains("as dev/parrot, thinking high"), "answered by the model picked before the edit: \(answer.label)")
        self.assertMenuShows(model: "Dev parrot", thinking: "High", "the chat")
        self.shot("editmodel-2-menu")
    }

    /// Editing the first message goes on in the same chat, with the model the chat shows.
    func testEditFirstMessageModel() {
        self.twoMessages("first one", "first two")
        self.pickModel("parrot")
        settle()
        self.pressMessage("first one")
        settle()
        self.app.descendants(matching: .any)["Edit"].firstMatch.tap()
        settle()
        self.type(" b")
        self.send()
        let answer = self.answer(to: "first one b")
        XCTAssertTrue(answer.waitForExistence(timeout: 20), "the edit is answered")
        self.app.waitForIdle()
        settle()
        self.shot("editfirst-0-answered")
        XCTAssertTrue(answer.label.contains("as dev/parrot, thinking off"), "answered by the model the chat showed: \(answer.label)")
    }

    /// A model and thinking level picked offline, then an edit: they reach the server first, in the order made, so
    /// the edit is answered with them, and the picker shows them before and after the server's docs arrive.
    func testEditThenPickModelOffline() {
        self.twoMessages("held one", "held two")
        self.server("stop")
        sleep(2)
        self.pickModel("parrot")
        settle()
        self.pickThinking("Low")
        settle()
        self.assertMenuShows(model: "Dev parrot", thinking: "Low", "the chat while offline")
        self.shot("editheld-0-offline")
        // The menu closed, by a tap beside it.
        self.point(0.1, 0.6).tap()
        settle()
        self.pressMessage("held two")
        settle()
        self.app.descendants(matching: .any)["Edit"].firstMatch.tap()
        settle()
        self.type(" b")
        self.send()
        sleep(1)
        self.server("start")
        let answer = self.answer(to: "held two b")
        XCTAssertTrue(answer.waitForExistence(timeout: 30), "the edit is answered once the server is back")
        self.app.waitForIdle()
        settle()
        self.shot("editheld-1-online")
        XCTAssertTrue(answer.label.contains("as dev/parrot, thinking low"), "answered by the model picked in the fork: \(answer.label)")
        self.assertMenuShows(model: "Dev parrot", thinking: "Low", "the chat with the server's docs")
        self.shot("editheld-2-menu")
    }

    /// Duplicate from the list copies the chat with the model it shows, picked after its last message.
    func testDuplicateKeepsModel() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("duplicate me")
        self.send()
        self.app.waitForIdle()
        settle()
        self.pickModel("parrot")
        settle()
        self.point(0.1, 0.08).tap()
        settle()
        let row = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'chatTitle' AND label BEGINSWITH[c] 'duplicate me' AND NOT (label CONTAINS '(copy)')")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5), "the chat in the list")
        row.press(forDuration: 1.2)
        settle()
        self.app.descendants(matching: .any)["Duplicate"].firstMatch.tap()
        self.app.waitForChat()
        settle()
        self.focusInput()
        self.type("in the copy")
        self.send()
        let answer = self.answer(to: "in the copy")
        XCTAssertTrue(answer.waitForExistence(timeout: 20), "the copy answers")
        self.app.waitForIdle()
        settle()
        self.shot("duplicate-0-answered")
        XCTAssertTrue(answer.label.contains("as dev/parrot"), "the copy answers with the model the chat showed: \(answer.label)")
        self.assertMenuShows(model: "Dev parrot", thinking: "Off", "the copy")
        self.shot("duplicate-1-menu")
    }

    /// Rename from the title menu: Telegram's alert, the title changes at once, the toast offers Undo; the list follows.
    func testRename() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("name me")
        self.send()
        self.app.waitForIdle()
        settle()
        self.openChatMenu()
        settle()
        self.shot("rename-0-menu")
        self.app.descendants(matching: .any)["Rename"].firstMatch.tap()
        settle()
        self.shot("rename-1-alert")
        self.app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 40) + "Release notes")
        settle()
        self.shot("rename-2-typed")
        self.app.buttons["Done"].firstMatch.tap()
        usleep(700_000)
        self.shot("rename-3-renamed")
        settle()
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("rename-4-list")
    }

    /// Files (docs/files.md): a message's file goes up from the phone and is named to the model; the agent's send_file
    /// shows its image as a photo and its files as Telegram's document rows, which download on a tap and open in Quick
    /// Look on the next.
    func testFiles() {
        let directory = "/tmp/tau-ui-files"
        try? FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
        try? "name,score\nalice,3\nbob,5\n".write(toFile: "\(directory)/scores.csv", atomically: true, encoding: .utf8)
        try? Data(count: 3_000_000).write(to: URL(fileURLWithPath: "\(directory)/build.zip"))
        // A new chat, with the file the document picker would give.
        self.launch(["-newChat", "YES", "-attachFile", "\(directory)/scores.csv", "-attachCaption", "what is in it?"])
        self.app.waitForIdle()
        settle()
        self.shot("files-0-sent")
        XCTAssertTrue(self.app.descendants(matching: .any)["scores.csv"].firstMatch.waitForExistence(timeout: 5), "the file's row, in the message")
        // The agent sends two files back.
        self.app.textViews.firstMatch.tap()
        self.type("!send \(directory)/scores.csv \(directory)/build.zip")
        self.send()
        self.app.waitForIdle()
        settle()
        self.shot("files-1-received")
        // build.zip: fetched on a tap, then opened on the next.
        let rows = self.app.otherElements.matching(identifier: "sentFiles")
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 5))
        let frame = rows.firstMatch.frame
        let zip = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: frame.minX + 22.0, dy: frame.maxY - 22.0))
        zip.tap()
        sleep(3)
        self.shot("files-2-downloaded")
        zip.tap()
        settle()
        self.shot("files-3-opened")
        XCTAssertFalse(self.app.descendants(matching: .any)["sentFiles"].firstMatch.isHittable, "Quick Look is over the chat")
    }

    /// A link written out in an answer: held, Telegram's link menu over the message, whose Copy Link copies it; a tap
    /// opens it in Safari's view.
    func testLinks() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("https://example.com/tau")
        self.send()
        let answer = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'assistantMessage' AND label BEGINSWITH 'You said'")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: 10))
        self.app.waitForIdle()
        settle()
        self.app.swipeDown()
        settle()
        // "You said: https://example.com/tau": the link after the first two words.
        let frame = answer.frame
        let link = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: frame.minX + 160.0, dy: frame.minY + 16.0))
        link.press(forDuration: 0.7)
        settle()
        self.shot("link-0-menu")
        let copyLink = self.app.descendants(matching: .any)["Copy Link"].firstMatch
        XCTAssertTrue(copyLink.waitForExistence(timeout: 3), "the link's menu")
        XCTAssertFalse(self.app.descendants(matching: .any)["Select"].firstMatch.exists, "not the message's menu")
        copyLink.tap()
        settle()
        XCTAssertFalse(copyLink.exists)
        link.tap()
        sleep(3)
        self.shot("link-1-safari")
        XCTAssertFalse(answer.isHittable, "Safari's view over the chat")
        // Its close button, top left.
        self.point(0.115, 0.095).tap()
        settle()
        XCTAssertTrue(answer.isHittable, "back in the chat")
    }

    /// The chat bar's New Chat: a fresh chat over this one, so Back comes back here; its menu's first row copies the
    /// chat's link.
    func testBarNewChat() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("pineapple")
        self.send()
        let answer = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'assistantMessage' AND label BEGINSWITH 'You said'")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: 10))
        settle()
        self.openChatMenu()
        settle()
        self.shot("bar-0-menu")
        // The menu's first row, the chat's title.
        self.point(0.7, 0.165).tap()
        settle()
        self.shot("bar-1-copied")
        // New Chat, left of ⋯.
        self.point(0.775, 0.097).tap()
        settle()
        self.shot("bar-2-new")
        XCTAssertFalse(answer.exists, "a new chat")
        self.point(0.1, 0.097).tap()
        settle()
        self.shot("bar-3-back")
        XCTAssertTrue(answer.exists, "back in the chat it came from")
    }

    /// Quote on selected text (docs/quotes.md): a word quoted into the empty field is a block, one quoted in the middle
    /// of a line a few words in it; what is sent has them in `<tau:quote>` (the echo says it back as written); a
    /// backspace after a quote takes it whole.
    func testQuote() {
        self.launch(["-newChat", "YES", "-send", "Alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa."])
        let answer = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'assistantMessage' AND label BEGINSWITH 'You said: Alpha'")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: 10))
        self.app.waitForIdle()
        settle()
        let origin = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
        func word(_ dx: CGFloat) -> XCUICoordinate {
            // On the answer's second line: "golf hotel india juliet kilo lima mike november".
            let frame = answer.frame
            return origin.withOffset(CGVector(dx: frame.minX + dx, dy: frame.minY + 41.0))
        }
        let quote = self.app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Quote'")).firstMatch
        word(246.0).doubleTap()
        XCTAssertTrue(quote.waitForExistence(timeout: 3), "Quote in the selection's menu")
        self.shot("quote-0-menu")
        quote.tap()
        settle()
        // A backspace on the line after it takes it whole: the field is empty again.
        self.app.keys["delete"].tap()
        settle()
        self.shot("quote-1-deleted")
        XCTAssertFalse(self.app.descendants(matching: .any)["send"].firstMatch.exists, "nothing left to send")
        word(246.0).doubleTap()
        XCTAssertTrue(quote.waitForExistence(timeout: 3))
        quote.tap()
        settle()
        self.type("huh cool")
        word(302.0).doubleTap()
        XCTAssertTrue(quote.waitForExistence(timeout: 3))
        quote.tap()
        settle()
        self.shot("quote-2-field")
        self.type("what")
        self.send()
        let echo = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'assistantMessage' AND label CONTAINS '<tau:quote>november</tau:quote> what'")).firstMatch
        XCTAssertTrue(echo.waitForExistence(timeout: 10), "sent with its quotes in tags")
        XCTAssertTrue(echo.label.contains("You said: <tau:quote>\nmike\n</tau:quote>\nhuh cool"), echo.label)
        self.app.waitForIdle()
        settle()
        self.shot("quote-3-sent")
    }

    /// A selection over a long answer: from a word, its knob held at the top scrolls the chat and the selection runs
    /// on through chunks, a table and code; a scroll by hand keeps it, its menu back once the list stops.
    func testSelectionScroll() {
        self.launch(["-newChat", "YES", "-send", "!doc 8"])
        self.app.waitForBusy()
        self.app.waitForIdle(timeout: 120)
        settle()
        let origin = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
        func at(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate { origin.withOffset(CGVector(dx: x, dy: y)) }
        let copy = self.app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Copy'")).firstMatch
        // "commits" in Paragraph 8.1, the left knob above it, held under the bar.
        at(227, 372).doubleTap()
        XCTAssertTrue(copy.waitForExistence(timeout: 3))
        self.shot("selscroll-0-word")
        at(205, 358).press(forDuration: 0.2, thenDragTo: at(100, 125), withVelocity: .default, thenHoldForDuration: 2.5)
        settle()
        self.shot("selscroll-1-scrolled")
        XCTAssertTrue(copy.waitForExistence(timeout: 3), "the menu after the knob")
        self.app.swipeDown()
        sleep(3)
        self.shot("selscroll-2-by-hand")
        XCTAssertTrue(copy.waitForExistence(timeout: 3), "still selected after a scroll, its menu back")
        at(200, 450).tap()
        settle()
        XCTAssertFalse(copy.exists, "a tap ends it")
    }

    /// A double tap on an answer's text selects the word there, in place, with Telegram's knobs and menu; Copy copies
    /// it and says so; a tap elsewhere ends a selection.
    func testDoubleTapSelect() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("pineapple")
        self.send()
        let answer = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'assistantMessage' AND label BEGINSWITH 'You said'")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: 10))
        self.app.waitForIdle()
        settle()
        self.app.swipeDown()
        settle()
        // "You said: pineapple": the last word of the first line.
        let frame = answer.frame
        let word = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: frame.minX + 130.0, dy: frame.minY + 16.0))
        word.doubleTap()
        settle()
        self.shot("select-0-word")
        let copy = self.app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Copy'")).firstMatch
        XCTAssertTrue(copy.waitForExistence(timeout: 3), "the selection's menu")
        copy.tap()
        settle()
        self.shot("select-1-copied")
        // The toast says so (not an accessibility element); the script checks the pasteboard.
        XCTAssertFalse(copy.exists, "the selection ends with its menu")
        // Again, the right knob dragged into the next line: the list stays, the selection grows.
        word.doubleTap()
        settle()
        XCTAssertTrue(copy.waitForExistence(timeout: 3))
        word.withOffset(CGVector(dx: 19.0, dy: 14.0)).press(forDuration: 0.1, thenDragTo: word.withOffset(CGVector(dx: 150.0, dy: 42.0)))
        settle()
        self.shot("select-3-extended")
        self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        settle()
        self.shot("select-2-ended")
        XCTAssertFalse(copy.exists, "ended by a tap elsewhere")
    }

    /// A code mode script (docs/codemode.md): one card with the script and a line per call; what it sent, after it,
    /// as send_file's own files; tapped, the whole script.
    func testCodemode() {
        let directory = "/tmp/tau-ui-code"
        try? FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
        try? "name,score\nalice,3\nbob,5\n".write(toFile: "\(directory)/scores.csv", atomically: true, encoding: .utf8)
        let script = """
        // Count the rows, then send the file.
        const count = await tools.bash({ command: "wc -l < \(directory)/scores.csv" });
        await tools.read({ path: "\(directory)/missing.txt" }).catch(() => null);
        await tools.send_file({ paths: ["\(directory)/scores.csv"] });
        await tools.subagent({ action: "spawn", name: "checker", message: "check the scores" });
        return `${count.output.trim()} lines`;
        """
        try? script.write(toFile: "\(directory)/script.js", atomically: true, encoding: .utf8)
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!code @\(directory)/script.js")
        self.send()
        let card = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'toolCard' AND label BEGINSWITH 'Code'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 10), "the script's card")
        let done = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'toolCard' AND label CONTAINS '3 lines'")).firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 30), "the script's output: \(card.label)")
        self.app.swipeDown()
        settle()
        self.shot("code-0-done")
        let label = card.label
        XCTAssertTrue(label.contains("4 calls"), label)
        XCTAssertTrue(label.contains("1 earlier call"), "folded, the last three: \(label)")
        XCTAssertTrue(label.contains("Subagent  checker"), label)
        XCTAssertTrue(label.contains("Read  tau-ui-code/missing.txt"), label)
        XCTAssertTrue(label.contains("Send  scores.csv"), label)
        XCTAssertTrue(label.contains("3 lines"), "its output: \(label)")
        XCTAssertFalse(label.contains("Script completed"), "not the header the model reads")
        // What it sent, as send_file's own; the subagent's card.
        XCTAssertTrue(self.app.otherElements.matching(identifier: "sentFiles").firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(self.app.descendants(matching: .any)["scores.csv"].firstMatch.exists)
        card.tap()
        settle()
        self.shot("code-1-expanded")
        XCTAssertTrue(card.label.contains("return `${count.output.trim()} lines`"), "the whole script: \(card.label)")
        XCTAssertTrue(card.label.contains("Bash  wc -l"), "every call: \(card.label)")
    }

    /// The photo picker's Send as File (its ... menu, as Telegram's): the photo goes as it is, a file, its row in the
    /// bubble (docs/files.md).
    func testSendPhotoAsFile() {
        self.launch(["-newChat", "YES"])
        self.app.buttons["attach"].firstMatch.tap()
        settle()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for label in ["Allow Full Access", "Allow Access to All Photos", "Allow"] where springboard.buttons[label].exists {
            springboard.buttons[label].tap()
            settle()
            break
        }
        self.point(0.5, 0.49).tap()
        settle()
        self.point(0.895, 0.375).tap()
        settle()
        self.shot("asfile-0-menu")
        let item = self.app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Send as File'")).firstMatch
        XCTAssertTrue(item.waitForExistence(timeout: 3))
        item.tap()
        // A HEIC photo: Telegram asks whether to keep it so; the alert goes once answered.
        let convert = self.app.descendants(matching: .any)["Convert to JPEG"].firstMatch
        if convert.waitForExistence(timeout: 3) {
            self.shot("asfile-0b-heic")
            convert.tap()
            settle()
            XCTAssertFalse(convert.exists, "the alert is gone")
        }
        self.app.waitForIdle()
        settle()
        self.shot("asfile-1-sent")
        XCTAssertTrue(self.app.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH[c] '.jpg' OR label ENDSWITH[c] '.heic' OR label ENDSWITH[c] '.jpeg' OR label ENDSWITH[c] '.png'")).firstMatch.waitForExistence(timeout: 5), "the photo's file row")
    }

    /// Hide, from the swipe actions: the chat leaves the list with Telegram's toast, and Undo brings it back; hidden
    /// again, it stays hidden after a relaunch, as the server's (on every device).
    func testHideChat() {
        self.launch([])
        settle()
        self.shot("hide-0-list")
        self.point(0.8, 0.24).press(forDuration: 0.05, thenDragTo: self.point(0.4, 0.24))
        settle()
        self.shot("hide-1-swipe")
        // Hide, left of Archive.
        self.point(0.76, 0.23).tap()
        settle()
        self.shot("hide-2-toast")
        // The toast's Undo.
        self.point(0.88, 0.806).tap()
        settle()
        self.shot("hide-3-undone")
        self.point(0.8, 0.24).press(forDuration: 0.05, thenDragTo: self.point(0.4, 0.24))
        settle()
        self.point(0.76, 0.23).tap()
        settle()
        self.app.terminate()
        self.launch([])
        settle()
        self.shot("hide-4-relaunched")
    }

    /// A server that turns the token away: its row says so, in red, while the other server works.
    func testRefusedToken() {
        self.launch(["-server2.url", mainServer, "-server2.token", "wrong-token-wrong-token"])
        sleep(6)
        self.point(0.82, 0.96).tap()
        settle()
        self.app.descendants(matching: .any)["Servers"].firstMatch.tap()
        XCTAssertTrue(self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "Token refused", "Token refused")).firstMatch.waitForExistence(timeout: 10))
        self.shot("refused")
    }

    /// A server's Time Zone: the server's own until one is chosen, found by searching, and the model reads its times
    /// in it; Same as Server goes back.
    func testTimeZone() {
        self.launch([])
        sleep(3)
        self.point(0.82, 0.96).tap()
        settle()
        self.app.descendants(matching: .any)["Servers"].firstMatch.tap()
        settle()
        self.point(0.5, 0.28).tap()
        settle()
        let row = self.app.descendants(matching: .any)["Time Zone"].firstMatch
        for _ in 0 ..< 4 where !row.isHittable {
            self.app.swipeUp()
        }
        row.tap()
        settle()
        self.shot("tz-0-picker")
        XCTAssertTrue(self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Same as Server")).firstMatch.exists)
        self.app.descendants(matching: .any)["Search"].firstMatch.tap()
        self.app.typeText("adel")
        settle()
        self.shot("tz-1-search")
        let adelaide = self.app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Adelaide")).firstMatch
        XCTAssertTrue(adelaide.waitForExistence(timeout: 3), "the search finds the zone by its city")
        // The first result (the list under the search has its row too, out of sight).
        self.point(0.5, 0.23).tap()
        settle()
        self.shot("tz-2-chosen")
        // The model reads its times in it.
        self.app.terminate()
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!raw 1")
        self.send()
        XCTAssertTrue(self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "GMT+10:30")).firstMatch.waitForExistence(timeout: 20), "the time, in Adelaide's offset")
        self.shot("tz-3-raw")
        // Back to the server's own.
        self.app.terminate()
        self.launch([])
        sleep(3)
        self.point(0.82, 0.96).tap()
        settle()
        self.app.descendants(matching: .any)["Servers"].firstMatch.tap()
        settle()
        self.point(0.5, 0.28).tap()
        settle()
        for _ in 0 ..< 4 where !row.isHittable {
            self.app.swipeUp()
        }
        row.tap()
        settle()
        self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Same as Server")).firstMatch.tap()
        settle()
        self.shot("tz-4-server")
    }

    /// Two servers: one list, Telegram's proxy-style server list, a server's page, and a new chat's card.
    func testMultiServer() throws {
        try XCTSkipIf(secondServer.isEmpty, "needs a second server (ios/Config/Local.example.env)")
        self.launch(secondServer)
        sleep(4)
        self.shot("multi-0-list")
        self.point(0.82, 0.96).tap()
        settle()
        self.app.descendants(matching: .any)["Servers"].firstMatch.tap()
        sleep(3)
        self.shot("multi-1-servers")
        self.point(0.5, 0.28).tap()
        settle()
        self.shot("multi-2-server")
        self.point(0.1, 0.08).tap()
        settle()
        let addServer = self.app.descendants(matching: .any)["Add Server"].firstMatch
        XCTAssertTrue(addServer.waitForExistence(timeout: 5), "Add Server")
        addServer.tap()
        settle()
        self.shot("multi-3-add")
        self.point(0.32, 0.49).tap()
        settle()
        // Back to the chat list, as it opens.
        self.launch(secondServer)
        sleep(3)
        // New Chat: straight into the chat, its card in the middle.
        self.point(0.9, 0.098).tap()
        settle()
        self.shot("multi-4-newchat")
        // Its server row: the servers to move it to.
        self.app.descendants(matching: .any)["newChatServer"].firstMatch.tap()
        settle()
        self.shot("multi-5-servers")
        self.point(0.5, 0.95).tap()
        settle()
        self.point(0.1, 0.08).tap()
        settle()
        // Held, compose lists the servers, the latest's first.
        self.point(0.9, 0.098).press(forDuration: 0.8)
        settle()
        self.shot("multi-6-compose-menu")
        XCTAssertTrue(self.app.descendants(matching: .any)[mainServerHostname].firstMatch.exists, "the servers to start on")
    }

    /// A background subagent: the chat is free at once, its card and the title say it works, and its answer arrives
    /// as its card.
    func testBackgroundSubagent() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("& reader fork thinking=high: $ sleep 10 && echo found the **bug**")
        self.send()
        sleep(4)
        self.shot("sub-0-working")
        // The title menu lists it, with what it does and for how long.
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Subagents"].firstMatch.tap()
        settle()
        self.shot("sub-0b-menu")
        self.point(0.5, 0.97).tap()
        settle()
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("sub-1-list")
        sleep(10)
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.shot("sub-2-answered")
    }

    /// A send that only switches a subagent's model: a card that says so under its task, with what it runs on now, and
    /// no spinner; the subagent's next answer is the new model's.
    func testSubagentSwitch() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("& scout: first look")
        self.send()
        self.app.waitForIdle()
        self.type("!tool subagent action=send name=scout model=dev/parrot thinking=high")
        self.send()
        let card = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'subagentCard' AND label BEGINSWITH 'scout  switched'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20.0))
        self.app.waitForIdle()
        XCTAssertEqual(card.label, "scout  switched\nfirst look\nparrot, thinking high")
        settle()
        self.shot("subswitch-0-card")
    }

    /// A subagent whose run fails: its note arrives as its card, which says it failed, not that it stopped.
    func testSubagentFailed() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("& fragile: !fatal broken")
        self.send()
        let card = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'subagentCard' AND label BEGINSWITH 'fragile  failed'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20.0))
        XCTAssertTrue(card.label.contains("fragile failed: the model failed (401: invalid x-api-key)."), card.label)
        XCTAssertFalse(card.label.contains("stopped"), card.label)
        self.app.waitForIdle()
        // The leader's answer to it came after: back to the card.
        self.app.swipeDown()
        settle()
        self.shot("subfail-0-card")
    }

    /// The history tools' cards (docs/history.md, In the app): the call on the first line, the result under it, a line
    /// per hit or message, folded to three; a tap folds and unfolds the card, as any tool card's; a failed call says
    /// why; in a script, a line of the code card.
    func testHistoryCards() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        let long = "axolotl four lives in the lakes of Xochimilco and grows back its limbs, which is why biologists study it so closely"
        for word in ["axolotl one", "axolotl two", "axolotl three", long] {
            self.type(word)
            self.send()
            XCTAssertTrue(self.app.waitForEcho(String(word.prefix(20))))
        }
        self.app.waitForIdle()
        // A page of a larger search: four hits of what the user wrote and the answers, the newest: by relevance the
        // four would depend on whether the message asking (whose text has the query) is indexed yet when the search runs,
        // which it is or not by the time the index's writer takes (a worker thread with a database file).
        self.type("!tool history_search query=axolotl in=this kinds=user,assistant limit=4 sort=newest")
        self.send()
        let search = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'toolCard' AND label BEGINSWITH 'History search'")).firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        self.app.waitForIdle()
        settle()
        XCTAssertTrue(search.label.contains("User, Answer"), "the kinds as a set: \(search.label)")
        XCTAssertTrue(search.label.contains("in this chat"), search.label)
        XCTAssertFalse(search.label.contains("results"), "no count line: \(search.label)")
        // Folded: three of the four it returned, and the one not shown; never the hits past the page.
        XCTAssertTrue(search.label.hasSuffix("\n1 more"), "folded to three of four: \(search.label)")
        self.shot("history-0-search")
        search.tap()
        settle()
        self.shot("history-1-search-expanded")
        // Unfolded: the four it returned, each on up to two lines, and no count after them.
        XCTAssertFalse(search.label.contains(" more"), "nothing it did not return: \(search.label)")
        XCTAssertTrue(search.label.contains("Xochimilco"), "the long one wraps: \(search.label)")
        XCTAssertFalse(self.app.descendants(matching: .any)["Show All"].exists, "no Show All")
        self.type("!tool history_read older=3 kinds=user,assistant")
        self.send()
        let read = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'toolCard' AND label BEGINSWITH 'History read'")).firstMatch
        XCTAssertTrue(read.waitForExistence(timeout: 10))
        self.app.waitForIdle()
        settle()
        // The chat by its title, then the arguments.
        XCTAssertTrue(read.label.hasPrefix("History read  Axolotl one    "), read.label)
        XCTAssertTrue(read.label.contains("User, Answer") && read.label.contains("3 older"), read.label)
        XCTAssertFalse(read.label.contains("messages"), read.label)
        self.shot("history-2-read")
        read.tap()
        settle()
        self.shot("history-3-read-expanded")
        self.type("!tool history_search query=quetzal in=this kinds=assistant")
        self.send()
        let empty = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'toolCard' AND label CONTAINS 'quetzal' AND label CONTAINS 'No results'")).firstMatch
        XCTAssertTrue(empty.waitForExistence(timeout: 10))
        self.app.waitForIdle()
        settle()
        self.shot("history-4-empty")
        self.type("!tool history_read link=tau://ffffffff/1")
        self.send()
        let failed = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'toolCard' AND label CONTAINS 'Not on this server'")).firstMatch
        XCTAssertTrue(failed.waitForExistence(timeout: 10))
        self.app.waitForIdle()
        settle()
        self.shot("history-5-failed")
        // Written to a file: the keyboard would curl the script's quotes.
        try? "await tools.history_search({ query: \"axolotl\", kinds: [\"user\"] });\nreturn \"done\";\n".write(toFile: "\(uiDirectory)/history.js", atomically: true, encoding: .utf8)
        self.type("!code @\(uiDirectory)/history.js")
        self.send()
        let script = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'toolCard' AND label BEGINSWITH 'Code' AND label CONTAINS 'History search'")).firstMatch
        XCTAssertTrue(script.waitForExistence(timeout: 10))
        self.app.waitForIdle()
        settle()
        self.shot("history-6-script")
        // A tap on a line folds the card again, as anywhere on it: lines open nothing.
        for _ in 0 ..< 8 where !search.isHittable {
            self.app.swipeDown(velocity: .slow)
            settle()
        }
        XCTAssertTrue(search.isHittable, "the search's card on screen")
        search.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 1.0)).withOffset(CGVector(dx: 0.0, dy: -24.0)).tap()
        settle()
        XCTAssertFalse(search.label.contains("Xochimilco"), "folded again: \(search.label)")
        self.shot("history-7-folded")
    }

    /// An answer in a chat that is not on screen: Telegram's banner; and Settings > Notifications.
    func testInAppNotification() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("$ sleep 5 && echo ready")
        self.send()
        settle()
        self.point(0.1, 0.08).tap()
        sleep(6)
        self.shot("notify-0-banner")
        sleep(5)
        self.point(0.82, 0.96).tap()
        settle()
        self.app.descendants(matching: .any)["Notifications"].firstMatch.tap()
        settle()
        self.shot("notify-1-settings")
        self.point(0.88, 0.426).tap()
        settle()
        self.shot("notify-2-push-on")
        self.point(0.88, 0.426).tap()
        settle()
    }

    /// Settings > Data and Storage, its storage and network screens, and clearing the cache.
    func testDataAndStorage() {
        self.launch(["-tab", "settings"])
        settle()
        self.app.descendants(matching: .any)["Data and Storage"].firstMatch.tap()
        settle()
        self.shot("data-0")
        self.app.descendants(matching: .any)["Storage Usage"].firstMatch.tap()
        settle()
        self.shot("data-1-storage")
        self.point(0.1, 0.08).tap()
        settle()
        self.app.descendants(matching: .any)["Network Usage"].firstMatch.tap()
        settle()
        self.shot("data-2-network")
    }

    /// Settings > Data and Storage > Storage Usage > Clear Cache: the transcripts leave the phone.
    private func clearCache() {
        self.launch(["-tab", "settings"])
        self.app.descendants(matching: .any)["Data and Storage"].firstMatch.tap()
        settle()
        self.app.descendants(matching: .any)["Storage Usage"].firstMatch.tap()
        settle()
        self.app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Clear Cache'")).firstMatch.tap()
        settle()
        // The sheet's button, by where it is: XCUITest finds the sheet's buttons not hittable.
        self.app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Clear ' AND NOT (label BEGINSWITH 'Clear Cache')")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        settle()
    }

    private func userMessage(_ text: String) -> XCUIElement {
        return self.app.descendants(matching: .any).matching(identifier: "userMessage").matching(NSPredicate(format: "label == %@", text)).firstMatch
    }

    /// A chat never waits for the network to open: the top of the list is preloaded, so one not opened since its
    /// transcript left the phone shows with the server gone; with nothing on the phone it opens with Telegram's spinner,
    /// and the transcript takes its place when the server is back.
    func testOpenWithoutWaiting() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("preload me")
        self.send()
        self.app.waitForIdle()
        settle()
        self.clearCache()
        // The list brings the chat back to the phone.
        self.launch([])
        sleep(3)
        self.server("stop")
        self.launch([])
        self.point(0.5, 0.24).tap()
        settle()
        self.shot("open-0-preloaded")
        XCTAssertTrue(self.userMessage("preload me").exists, "preloaded")

        self.clearCache()
        self.launch([])
        self.point(0.5, 0.24).tap()
        settle()
        self.shot("open-1-loading")
        XCTAssertFalse(self.userMessage("preload me").exists)
        self.server("start")
        sleep(5)
        self.shot("open-2-loaded")
        XCTAssertTrue(self.userMessage("preload me").exists, "loaded once the server is back")
    }

    /// The τ while the agent has written nothing yet, then the answer with when it came and how long it took.
    func testWaitingAndFooter() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("~3 hello **there**")
        self.send()
        settle()
        self.shot("wait-0")
        settle()
        self.shot("wait-1")
        self.app.waitForIdle()
        settle()
        self.shot("wait-2-answer")
    }

    /// A new chat moved to another server stays the same screen, with what was written; back is the list.
    func testNewChatNavigation() throws {
        try XCTSkipIf(secondServer.isEmpty, "needs a second server (ios/Config/Local.example.env)")
        self.launch(secondServer)
        sleep(4)
        self.point(0.9, 0.098).tap()
        settle()
        self.focusInput()
        self.type("carry me")
        settle()
        self.shot("nav-0-keyboard")
        self.app.descendants(matching: .any)["newChatServer"].firstMatch.tap()
        settle()
        self.shot("nav-1-servers")
        // The other server (the chat starts on the latest chat's, the second server's here).
        self.app.descendants(matching: .any)[mainServerHostname].firstMatch.tap()
        settle()
        self.shot("nav-3-moved")
        XCTAssertEqual(self.app.textViews.firstMatch.value as? String, "carry me", "what was written moves with it")
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("nav-4-back")
        // The list, not the chat it started as.
        XCTAssertFalse(self.app.descendants(matching: .any)["newChatServer"].firstMatch.exists)
    }

    /// Compaction from the title menu: its pill with the τ and its time, messages go on meanwhile, then the summary's
    /// card, which unfolds, and Continue with Full Context.
    func testCompaction() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        for text in ["one two three four five six seven", "eight nine ten eleven twelve", "thirteen fourteen fifteen"] {
            self.type(text)
            self.send()
            self.app.waitForIdle()
            settle()
        }
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Compact Context"].firstMatch.tap()
        usleep(1_500_000)
        self.shot("compact-0-pill")
        self.focusInput()
        self.type("while compacting")
        self.send()
        usleep(1_000_000)
        self.shot("compact-1-during")
        sleep(5)
        self.shot("compact-2-card")
        let card = self.app.descendants(matching: .any).matching(identifier: "compactionCard").firstMatch
        _ = card.waitForExistence(timeout: 5.0)
        card.tap()
        settle()
        self.shot("compact-3-expanded")
        card.press(forDuration: 1.0)
        settle()
        self.shot("compact-4-menu")
        self.app.descendants(matching: .any)["Continue with Full Context"].firstMatch.tap()
        settle()
        self.shot("compact-5-restored")
    }

    /// A tool past a second ticks its time; once done it keeps how long it took. The title counts the run.
    func testToolTimer() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("$ sleep 4 && echo done")
        self.send()
        sleep(3)
        self.shot("timer-0-running")
        sleep(4)
        self.shot("timer-1-done")
    }

    /// The Subagents list in the title menu keeps time while it is open, without moving.
    func testSubagentMenuTicks() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("& ticker: $ sleep 30 && echo ok")
        self.send()
        sleep(4)
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Subagents"].firstMatch.tap()
        settle()
        self.shot("tick-0")
        sleep(2)
        self.shot("tick-1")
    }

    /// Provider errors: while the server retries, the τ says when it asks again and why, and the answer that comes
    /// says it was retried; an error that stands is a card with Retry, which asks the model again where the run stopped.
    func testModelErrors() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!overloaded 2 hello")
        self.send()
        settle()
        self.shot("err-0-retrying")
        sleep(2)
        self.shot("err-1-retrying-again")
        sleep(8)
        self.shot("err-2-answered")
        self.type("!fatal broken")
        self.send()
        self.app.waitForIdle()
        settle()
        self.shot("err-3-failed")
        let card = self.app.descendants(matching: .any).matching(identifier: "modelError").firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5.0))
        let frame = card.frame
        self.app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.minX + frame.width * 0.75, dy: frame.maxY - 20.0)).tap()
        sleep(3)
        self.shot("err-4-retried")
    }

    /// Retry on an error card continues the run where it stopped (durable's continue): the answer comes, and the
    /// message is in the chat once, not sent again. Once answered, the card is gone; an error card from before a later
    /// message has no Retry.
    func testRetryContinues() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!flaky once")
        self.send()
        self.app.waitForIdle()
        settle()
        let card = self.app.descendants(matching: .any).matching(identifier: "modelError").firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5.0))
        XCTAssertEqual(card.value as? String, "retry")
        XCTAssertTrue(card.label.hasPrefix("The model failed: "), card.label)
        self.shot("retry-0-failed")
        let frame = card.frame
        self.app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.midX, dy: frame.maxY - 20.0)).tap()
        XCTAssertTrue(self.app.waitForEcho("!flaky once"))
        self.app.waitForIdle()
        settle()
        self.shot("retry-1-answered")
        XCTAssertEqual(self.userMessages("!flaky once").count, 1, "sent once")
        XCTAssertFalse(card.exists, "the answer replaces the card")
        // A card that stands, and a message after it: that card's run is not the latest, so it has no Retry.
        self.type("!fatal broken")
        self.send()
        self.app.waitForIdle()
        settle()
        XCTAssertTrue(card.waitForExistence(timeout: 5.0))
        // An invalid key: the way to the accounts too.
        XCTAssertEqual(card.value as? String, "retry, accounts")
        self.type("after")
        self.send()
        XCTAssertTrue(self.app.waitForEcho("after"))
        self.app.waitForIdle()
        settle()
        XCTAssertTrue(card.exists)
        XCTAssertFalse((card.value as? String ?? "").contains("retry"), "no Retry on an earlier run's card")
        self.shot("retry-2-earlier")
    }

    /// A chat whose run failed with a follow-up queued behind it, which durable holds until the next input (its
    /// `settings.afterFailedRun`): a tool runs, a steer makes the model fail after it, a follow-up waits.
    private func heldChat(_ title: String) throws -> Int {
        let server = try DevServerClient(url: devServer)
        let id = try server.create(title)
        _ = try server.submit(id, "$ sleep 4")
        sleep(1)
        try server.request("conversation.submit", ["conversationId": id, "requestId": UUID().uuidString, "content": "!fatal stop", "whenBusy": "steer"])
        try server.request("conversation.submit", ["conversationId": id, "requestId": UUID().uuidString, "content": "held follow-up", "whenBusy": "followUp"])
        let held = waitUntil(30) {
            guard let docs = (try? server.request("conversation.subscribe", ["conversationId": id]))?.object("docs") else {
                return false
            }
            let live = docs.object("pi.live") ?? [:]
            let inbox = docs.object("pi.inbox")?["items"] as? [Any] ?? []
            return live["run"] == nil && live["runFailure"] != nil && !inbox.isEmpty
        }
        XCTAssertTrue(held, "the run failed with the follow-up held")
        return id
    }

    /// Held inputs are not work: after a failed run the chat is idle (no timer, no Stop, the error card), the held
    /// follow-up shows in the queue panel as waiting for the next message, and the next message goes out normally,
    /// the held one before it.
    func testHeldAfterFailedRun() throws {
        let id = try self.heldChat("Held")
        self.launch(["-openChat", "\(id)"])
        XCTAssertTrue(self.app.waitForIdle(timeout: 10), "idle, not working")
        settle()
        self.shot("held-0-idle")
        let card = self.app.descendants(matching: .any).matching(identifier: "modelError").firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5.0), "the run's error card")
        let title = self.app.staticTexts["accessoryTitle"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5), "the queue panel")
        XCTAssertEqual(title.label, "Waits for your next message")
        XCTAssertEqual(self.accessoryText, "held follow-up")
        self.focusInput()
        self.type("next one")
        self.shot("held-1-typing")
        self.send()
        XCTAssertTrue(self.userMessage("held follow-up").waitForExistence(timeout: 15), "the held follow-up goes in")
        XCTAssertTrue(self.app.waitForEcho("next one"))
        self.app.waitForIdle()
        settle()
        self.shot("held-2-sent")
        XCTAssertFalse(title.exists && title.isHittable, "nothing queued")
        XCTAssertEqual(self.userMessages("next one").count, 1, "sent once")
        let held = self.userMessages("held follow-up").first?.frame.minY ?? 0
        let next = self.userMessages("next one").first?.frame.minY ?? 0
        XCTAssertLessThan(held, next, "the held follow-up before the new message")
    }

    /// Retry on the failed run's card continues it with what was held behind it.
    func testHeldRetry() throws {
        let id = try self.heldChat("Held retry")
        self.launch(["-openChat", "\(id)"])
        XCTAssertTrue(self.app.waitForIdle(timeout: 10), "idle, not working")
        let card = self.app.descendants(matching: .any).matching(identifier: "modelError").firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5.0), "the run's error card")
        XCTAssertEqual(card.value as? String, "retry, accounts")
        // Retry is the right half of the card's buttons, beside Accounts.
        let frame = card.frame
        self.app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.minX + frame.width * 0.75, dy: frame.maxY - 20.0)).tap()
        XCTAssertTrue(self.app.waitForEcho("held follow-up"), "the held follow-up goes in and is answered")
        self.app.waitForIdle()
        settle()
        self.shot("held-3-retried")
        let title = self.app.staticTexts["accessoryTitle"].firstMatch
        XCTAssertFalse(title.exists && title.isHittable, "nothing queued")
    }

    /// A compaction that fails says so once, as it happens, in words (not the provider's JSON); reopening the chat
    /// says nothing again, and the transcript's row keeps the error.
    func testCompactionFailureOnce() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!compact-fail please")
        self.send()
        self.app.waitForIdle()
        settle()
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Compact Context"].firstMatch.tap()
        let toasts = self.app.descendants(matching: .any)["chatToasts"].firstMatch
        XCTAssertTrue(waitUntil(20) { toasts.exists && toasts.label.contains("could not be compacted") }, "the failure said as it happens")
        usleep(500_000)
        self.shot("compactfail-0-toast")
        XCTAssertTrue(toasts.label.contains("could not be compacted: 400: prompt is too long"), toasts.label)
        XCTAssertFalse(toasts.label.contains("{"), "no JSON: \(toasts.label)")
        let pill = self.app.descendants(matching: .any).matching(identifier: "compactionPill").firstMatch
        XCTAssertTrue(pill.waitForExistence(timeout: 10), "the compaction's row")
        XCTAssertEqual(pill.label, "Compaction failed: 400: prompt is too long")
        // Reopened: no toast; the row says it.
        self.point(0.1, 0.08).tap()
        settle()
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        sleep(3)
        self.shot("compactfail-1-reopened")
        XCTAssertFalse(toasts.exists && toasts.label.contains("could not be compacted"), "no toast on reopening")
        XCTAssertEqual(pill.label, "Compaction failed: 400: prompt is too long")
        // And after a relaunch.
        self.launch([])
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        sleep(3)
        self.shot("compactfail-2-relaunched")
        XCTAssertFalse(toasts.exists && toasts.label.contains("could not be compacted"), "no toast after a relaunch")
        XCTAssertTrue(pill.waitForExistence(timeout: 5), "the row after a relaunch")
    }

    private func userMessages(_ text: String) -> [XCUIElement] {
        return self.app.descendants(matching: .any).matching(identifier: "userMessage").matching(NSPredicate(format: "label == %@", text)).allElementsBoundByIndex
    }

    /// Pinned chats, as Telegram's: Pin from the menu puts the chat on top with the pin where the badge goes; the
    /// latest pin is first; a right swipe offers Unpin.
    func testPinnedChats() {
        for text in ["pin one", "pin two", "pin three"] {
            self.launch(["-newChat", "YES"])
            self.focusInput()
            self.type(text)
            self.send()
            self.app.waitForIdle()
            settle()
            self.app.terminate()
        }
        self.launch([])
        // Pins an earlier run left.
        for _ in 0 ..< 4 {
            self.point(0.5, 0.24).press(forDuration: 1.0)
            settle()
            let unpin = self.app.descendants(matching: .any)["Unpin"].firstMatch
            if unpin.exists {
                unpin.tap()
                settle()
            } else {
                self.point(0.5, 0.97).tap()
                settle()
                break
            }
        }
        self.point(0.5, 0.414).press(forDuration: 1.0)
        settle()
        self.app.descendants(matching: .any)["Pin"].firstMatch.tap()
        settle()
        self.point(0.5, 0.414).press(forDuration: 1.0)
        settle()
        self.app.descendants(matching: .any)["Pin"].firstMatch.tap()
        settle()
        self.shot("pin-0-list")
        let row = self.point(0.3, 0.24)
        row.press(forDuration: 0.05, thenDragTo: self.point(0.8, 0.24))
        settle()
        self.shot("pin-1-swipe")
        self.point(0.24, 0.235).tap()
        settle()
        self.shot("pin-2-unpinned")
        // Leave the list as found.
        self.point(0.5, 0.24).press(forDuration: 1.0)
        settle()
        self.app.descendants(matching: .any)["Unpin"].firstMatch.tap()
        settle()
    }

    /// Search as Telegram's: the field under the title; chats by title, then messages from the server's index, the
    /// word being typed matching as a prefix; a message opens its chat at itself with the words marked.
    func testSearch() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("the quokka eats a quince by the river")
        self.send()
        self.app.waitForIdle()
        settle()
        self.app.terminate()
        self.launch([])
        self.shot("search-0-list")
        let field = self.app.descendants(matching: .any)["chatSearch"].firstMatch
        if field.waitForExistence(timeout: 3.0) {
            field.tap()
        } else {
            self.point(0.5, 0.14).tap()
        }
        settle()
        self.type("quok")
        settle()
        self.shot("search-1-typing")
        self.type("ka river")
        settle()
        self.shot("search-2-results")
        // The first message result, under the Messages header.
        self.point(0.5, 0.21).tap()
        settle()
        self.shot("search-3-opened")
        // Back: the search as it was; cleared, the chat just opened under Recent; Cancel, the list and the tab bar.
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("search-4-back")
        self.point(0.81, 0.095).tap()
        settle()
        self.shot("search-5-recent")
        self.point(0.93, 0.095).tap()
        settle()
        self.shot("search-6-closed")
    }

    /// Search in a chat, from the title menu: the field replaces the title, the count and arrows the input panel, and
    /// the newest match is shown with its words marked; Up goes to an older one.
    func testChatSearch() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        for text in ["a kiwi in the morning", "nothing here", "another kiwi at night", "plain words"] {
            self.type(text)
            self.send()
            self.app.waitForIdle()
            settle()
        }
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Search"].firstMatch.tap()
        settle()
        self.type("kiwi")
        settle()
        self.shot("chatsearch-0-results")
        self.app.descendants(matching: .any)["previous result"].firstMatch.tap()
        settle()
        self.shot("chatsearch-1-older")
        self.app.descendants(matching: .any)["closeSearch"].firstMatch.tap()
        settle()
        self.shot("chatsearch-2-closed")
    }

    /// Settings > Usage: the span, the overview with its changes, the days by model, the models and the top chats.
    /// Against a copy of a server that spent something: `TAU_USAGE_SERVER`, default port 7981.
    func testUsage() {
        self.launch(["-tab", "settings"], server: ProcessInfo.processInfo.environment["TAU_USAGE_SERVER"] ?? "ws://127.0.0.1:7981")
        settle()
        self.app.descendants(matching: .any)["Usage"].firstMatch.tap()
        settle()
        self.shot("usage-0")
        self.point(0.885, 0.58).tap()
        settle()
        self.shot("usage-1-day")
        self.app.swipeUp()
        settle()
        self.shot("usage-2-models")
    }

    /// The prompt cache, against a dev server whose model keeps it 15 s (`--dev-cache-ttl 15`, `TAU_CACHE_SERVER`,
    /// default port 7982): "warm" in the Usage row, the cache's time left in its submenu while a command keeps the run
    /// working and refreshes keep it, then what they cost and saved, then expired. Settings > Usage counts the refreshes.
    func testPromptCache() {
        self.launch(["-newChat", "YES"], server: ProcessInfo.processInfo.environment["TAU_CACHE_SERVER"] ?? "ws://127.0.0.1:7982")
        self.focusInput()
        self.type("hello")
        self.send()
        self.app.waitForIdle()
        settle()
        self.type("$ sleep 24")
        self.send()
        sleep(9)
        self.openChatMenu()
        settle()
        self.shot("pc-0-menu")
        self.app.descendants(matching: .any)["Usage"].firstMatch.tap()
        settle()
        self.shot("pc-1-usage")
        sleep(2)
        self.shot("pc-2-ticking")
        self.point(0.5, 0.9).tap()
        sleep(18)
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Usage"].firstMatch.tap()
        settle()
        self.shot("pc-3-done")
        sleep(16)
        self.shot("pc-4-expired")
        self.point(0.5, 0.9).tap()
        settle()
        self.openChatMenu()
        settle()
        self.shot("pc-5-menu-cold")
        self.launch(["-tab", "settings"], server: ProcessInfo.processInfo.environment["TAU_CACHE_SERVER"] ?? "ws://127.0.0.1:7982")
        settle()
        self.app.descendants(matching: .any)["Usage"].firstMatch.tap()
        settle()
        self.app.swipeUp()
        settle()
        self.shot("pc-6-settings-usage")
    }

    /// Photos: the attachment menu through each step, then albums of two, three and five in Telegram's mosaic, one with
    /// a caption.
    func testPhotoAlbums() {
        self.launch(["-newChat", "YES"])
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        func openPicker(_ name: String) {
            self.app.buttons["attach"].firstMatch.tap()
            settle()
            for label in ["Allow Full Access", "Allow Access to All Photos", "Allow"] where springboard.buttons[label].exists {
                springboard.buttons[label].tap()
                settle()
                break
            }
            self.shot("album-\(name)-0-open")
        }
        func pick(_ cells: [(CGFloat, CGFloat)], _ name: String) {
            for (index, cell) in cells.enumerated() {
                self.point(cell.0, cell.1).tap()
                usleep(700_000)
                if index == 0 {
                    self.shot("album-\(name)-1-one")
                }
            }
            settle()
            self.shot("album-\(name)-2-picked")
        }
        func send(_ name: String) {
            let button = self.app.descendants(matching: .any)["attachment-send"].firstMatch
            if button.waitForExistence(timeout: 2) {
                button.tap()
            }
            sleep(3)
            self.shot("album-\(name)-3-sent")
        }
        openPicker("a")
        pick([(0.5, 0.49), (0.83, 0.49)], "a")
        send("a")
        openPicker("b")
        pick([(0.5, 0.49), (0.83, 0.49), (0.5, 0.64)], "b")
        self.point(0.4, 0.955).tap()
        settle()
        self.shot("album-b-2-keyboard")
        self.app.typeText("three of them")
        settle()
        self.shot("album-b-2-caption")
        send("b")
        openPicker("c")
        pick([(0.5, 0.49), (0.83, 0.49), (0.5, 0.64), (0.83, 0.64), (0.17, 0.79)], "c")
        self.app.swipeUp()
        settle()
        self.shot("album-c-2-expanded")
        send("c")
        // Text written first, then photos: it becomes their caption.
        self.focusInput()
        self.type("a caption I wrote first")
        openPicker("d")
        pick([(0.5, 0.49)], "d")
        self.shot("album-d-2-caption")
        send("d")
        // Editing a message, then photos: the edit becomes their caption, and the edited message has them.
        self.focusInput()
        self.type("plain words")
        self.send()
        self.app.waitForIdle()
        settle()
        self.pressMessage("plain words")
        settle()
        self.app.descendants(matching: .any)["Edit"].firstMatch.tap()
        settle()
        self.type(" and a photo")
        openPicker("e")
        pick([(0.83, 0.49)], "e")
        self.shot("album-e-2-caption")
        send("e")
        sleep(3)
        self.shot("album-e-4-forked")
        // Written, then the menu closed without sending: the field has it back, as edited in the caption.
        self.focusInput()
        self.type("kept")
        openPicker("f")
        pick([(0.5, 0.49)], "f")
        self.point(0.4, 0.955).tap()
        settle()
        self.app.typeText(" too")
        self.shot("album-f-2-edited")
        self.point(0.096, 0.117).tap()
        settle()
        self.shot("album-f-3-closing")
        for label in ["Discard", "Discard Selection", "Cancel"] where self.app.buttons[label].exists {
            self.app.buttons[label].tap()
            break
        }
        sleep(2)
        self.shot("album-f-4-returned")
    }

    /// An image the model read, in its tool card, fetched by reference; a tap opens it in the media viewer. Photos the
    /// user sent come back by reference too, from the phone's own copy. Writes /tmp/tau-read-test.png, which the dev server reads.
    func testModelImages() {
        // The image the model reads, made here: one left in /tmp is gone after the Mac restarts.
        let size = CGSize(width: 600.0, height: 400.0)
        let png = UIGraphicsImageRenderer(size: size).pngData { context in
            UIColor(red: 0.95, green: 0.34, blue: 0.6, alpha: 1.0).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            UIColor.white.setFill()
            context.fill(CGRect(x: 150.0, y: 100.0, width: 300.0, height: 200.0))
        }
        XCTAssertNoThrow(try png.write(to: URL(fileURLWithPath: "/tmp/tau-read-test.png")))
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!read /tmp/tau-read-test.png")
        self.send()
        settle()
        self.shot("mi-0-loading")
        sleep(4)
        self.shot("mi-1-card")
        self.app.descendants(matching: .any).matching(identifier: "photo").firstMatch.tap()
        settle()
        self.shot("mi-2-viewer")
        self.app.swipeDown()
        settle()
        self.shot("mi-3-closed")
        // Relaunched: the transcript from the cache, the image from the media cache.
        self.launch([])
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.shot("mi-4-relaunched")
    }

    /// Dictation, with the stand-in engine: the field's microphone listens, a disc with the blob in its place, and the
    /// words come in; with text written, Send stays beside it while it adds to the text.
    func testDictation() {
        self.launch(["-newChat", "YES", "-mockDictation", "YES", "-dictation.aqua.streaming", "YES"])
        self.app.descendants(matching: .any)["microphone"].firstMatch.tap()
        settle()
        self.shot("dict-0-listening")
        sleep(2)
        self.shot("dict-1-more")
        // Its stop button once listening has begun: on a loaded Mac that takes more than the settle.
        let stop = self.app.descendants(matching: .any)["stopDictation"].firstMatch
        XCTAssertTrue(stop.waitForExistence(timeout: 5), "listening")
        stop.tap()
        settle()
        self.shot("dict-2-stopped")
        self.focusInput()
        self.type(" Then")
        settle()
        self.app.descendants(matching: .any)["microphone"].firstMatch.tap()
        settle()
        self.shot("dict-3-append")
        XCTAssertTrue(stop.waitForExistence(timeout: 5), "listening again")
        stop.tap()
        settle()
        XCTAssertTrue(self.app.descendants(matching: .any)["send"].firstMatch.waitForExistence(timeout: 3))
        self.shot("dict-4-send")
    }

    /// Dictation without streaming (Show Words While Speaking off, the default): no words while listening, all of
    /// them at Stop. Undo takes the dictation out in one step, after it the typing before it; Redo puts it back.
    func testDictationWithoutStreaming() {
        self.launch(["-newChat", "YES", "-mockDictation", "YES", "-dictation.aqua.streaming", "NO"])
        let field = self.app.textViews.firstMatch
        self.focusInput()
        self.type("Note:")
        self.app.descendants(matching: .any)["microphone"].firstMatch.tap()
        let stop = self.app.descendants(matching: .any)["stopDictation"].firstMatch
        XCTAssertTrue(stop.waitForExistence(timeout: 5), "listening")
        sleep(2)
        self.shot("dictns-0-listening")
        XCTAssertEqual(field.value as? String, "Note:", "no words while listening")
        stop.tap()
        let heard = NSPredicate(format: "value BEGINSWITH %@", "Note: Let's also")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: heard, object: field)], timeout: 5), .completed, "the words at Stop")
        self.shot("dictns-1-stopped")
        let dictated = field.value as? String ?? ""
        field.typeKey("z", modifierFlags: .command)
        settle()
        XCTAssertEqual(field.value as? String, "Note:", "Undo takes the dictation out")
        field.typeKey("z", modifierFlags: [.command, .shift])
        settle()
        XCTAssertEqual(field.value as? String, dictated, "Redo puts it back")
        field.typeKey("z", modifierFlags: .command)
        settle()
        field.typeKey("z", modifierFlags: .command)
        settle()
        let rest = field.value as? String ?? ""
        XCTAssertTrue(rest.isEmpty || rest == field.placeholderValue, "then the typing before it, got \(rest)")
    }

    /// The Live Activity: a message sent puts the chat in the island while it works, the minutes counting; on the lock
    /// screen a card; done, a check.
    func testLiveActivity() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("$ sleep 75 && echo the build passes")
        self.send()
        sleep(3)
        XCUIDevice.shared.press(.home)
        sleep(3)
        self.shot("la-0-island")
        // The island, held: its expanded view.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.025)).press(forDuration: 1.2)
        settle()
        self.shot("la-1-expanded")
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)).tap()
        settle()
        XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
        sleep(2)
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        settle()
        self.shot("la-2-lock")
        // Back in the app until it answers, so the activity hears it.
        XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
        settle()
        self.app.activate()
        sleep(75)
        XCUIDevice.shared.press(.home)
        sleep(3)
        self.shot("la-3-done")
        self.app.activate()
    }

    /// Three chats at once: two working, one done, in the island (how many work), expanded (a row each) and on the lock
    /// screen.
    func testLiveActivityChats() {
        self.launch(["-newChat", "YES"])
        for (index, text) in ["$ sleep 90 && echo first", "$ sleep 90 && echo second", "$ sleep 4 && echo all green"].enumerated() {
            if index > 0 {
                self.point(0.1, 0.08).tap()
                settle()
                self.point(0.9, 0.098).tap()
                settle()
            }
            self.focusInput()
            self.type(text)
            self.send()
            self.app.waitForIdle()
            settle()
        }
        sleep(6)
        self.point(0.1, 0.08).tap()
        settle()
        XCUIDevice.shared.press(.home)
        sleep(3)
        self.shot("lac-0-island")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.025)).press(forDuration: 1.2)
        settle()
        self.shot("lac-1-expanded")
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)).tap()
        settle()
        XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
        sleep(2)
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        settle()
        self.shot("lac-2-lock")
        XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
        settle()
        self.app.activate()
    }

    /// Folders: none seeded with one server; Settings > Chat Folders, a new folder and its chat picker, twice; the tabs
    /// under the search field, a tab's list, a swipe back to All, a tab's menu.
    func testFolders() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("folder one")
        self.send()
        self.app.waitForIdle()
        settle()
        self.launch(["-tab", "settings", "-folders", "YES"])
        settle()
        XCTAssertFalse(self.app.descendants(matching: .any)["All"].firstMatch.exists, "no folders seeded for one server")
        self.app.descendants(matching: .any)["Chat Folders"].firstMatch.tap()
        settle()
        self.shot("fold-4-settings")
        for (index, kind) in ["Working", "Unread"].enumerated() {
            self.app.descendants(matching: .any)["Create a New Folder"].firstMatch.tap()
            settle()
            if index == 0 {
                self.shot("fold-5-new")
            }
            self.app.descendants(matching: .any)["Add Chats"].firstMatch.tap()
            settle()
            if index == 0 {
                self.shot("fold-6-picker")
            }
            self.app.descendants(matching: .any)[kind].firstMatch.tap()
            settle()
            self.point(0.9, 0.08).tap()
            settle()
            if index == 0 {
                self.shot("fold-7-named")
            }
            self.point(0.88, 0.08).tap()
            settle()
        }
        self.app.terminate()
        self.launch(["-folders", "keep"])
        sleep(3)
        self.shot("fold-0-tabs")
        // The tabs, All, Working and Unread, are not elements of their own: by where they are.
        self.point(0.5, 0.226).tap()
        settle()
        self.shot("fold-1-folder")
        self.app.swipeRight()
        settle()
        self.shot("fold-2-swiped")
        self.point(0.5, 0.226).press(forDuration: 1.0)
        settle()
        self.shot("fold-3-menu")
        self.point(0.5, 0.95).tap()
        settle()
        self.point(0.83, 0.226).tap()
        settle()
        self.shot("fold-8-empty")
        self.point(0.5, 0.226).press(forDuration: 1.0)
        settle()
        self.shot("fold-9-menu")
        self.app.descendants(matching: .any)["Reorder Tabs"].firstMatch.tap()
        settle()
        self.shot("fold-10-reorder")
        self.point(0.9, 0.08).tap()
        settle()
        self.point(0.5, 0.14).tap()
        settle()
        self.shot("fold-11-search")
        self.type("sleep")
        settle()
        self.shot("fold-12-results")
        self.type("qqqzz")
        settle()
        self.shot("fold-13-none")
    }

    /// Reading back while a long answer streams: scrolled up a little, then a lot, then back to the end; every half second
    /// a screenshot, to see blocks overlap or the row jump.
    func testStreamingScroll() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        // Sixty sections: at the dev server's 80 tokens a second, streaming for the whole of what follows.
        self.type("!doc 60")
        self.send()
        sleep(6)
        self.app.swipeDown()
        self.shot("ss-00")
        for index in 1 ... 12 {
            usleep(500_000)
            self.shot(String(format: "ss-%02d", index))
        }
        self.point(0.5, 0.4).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.55))
        for index in 13 ... 24 {
            usleep(500_000)
            self.shot(String(format: "ss-%02d", index))
        }
        self.app.swipeUp()
        self.app.swipeUp()
        for index in 25 ... 30 {
            usleep(500_000)
            self.shot(String(format: "ss-%02d", index))
        }
        // The arrow to the end: there the list follows the answer again.
        self.point(0.92, 0.885).tap()
        for index in 31 ... 40 {
            usleep(500_000)
            self.shot(String(format: "ss-%02d", index))
        }
        // Done: the whole answer as it stays, from its end back to its start.
        self.app.waitForIdle(timeout: 120)
        settle()
        self.shot("ss-done-0")
        for index in 1 ... 3 {
            self.app.swipeDown()
            self.app.swipeDown()
            settle()
            self.shot("ss-done-\(index)")
        }
    }

    /// A word of an answer still streaming, double tapped: selected with its menu, which stays by it while the answer
    /// goes on (the row grows down the screen meanwhile); once the selection ends, the chat follows the answer again.
    func testSelectWhileStreaming() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!doc 20")
        self.send()
        sleep(5)
        let copy = self.app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Copy'")).firstMatch
        self.shot("sws-pre")
        // Well above the field, where the end of what shows is: text there may not show yet when the tap lands, and a
        // double tap past the reveal selects nothing. Words, not a table or the room between blocks: tried a few places.
        for y in [0.33, 0.27, 0.39, 0.21] where !copy.exists {
            self.point(0.5, y).doubleTap()
            _ = copy.waitForExistence(timeout: 1.5)
        }
        self.shot("sws-tapped")
        XCTAssertTrue(copy.exists, "the selection's menu while the answer streams")
        let before = copy.frame
        self.shot("sws-0-selected")
        sleep(2)
        self.shot("sws-1-still")
        XCTAssertEqual(self.app.chatState, "busy", "the answer still streams")
        XCTAssertTrue(copy.exists, "the selection outlives the text that came")
        XCTAssertEqual(copy.frame.minY, before.minY, accuracy: 2.0, "the menu stays by the word")
        // A tap elsewhere, in the same answer but not on its text (its right margin), ends it; the chat goes back to the
        // end.
        self.point(0.98, 0.45).tap()
        sleep(1)
        self.shot("sws-2-ended")
        XCTAssertFalse(copy.exists)
        XCTAssertFalse(self.app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Quote'")).firstMatch.exists)
        XCTAssertFalse(self.app.descendants(matching: .any)["downButton"].firstMatch.isHittable, "at the end again")
    }

    /// The streaming answer leaves the screen (the user reads an older one) and comes back: it goes on where it was,
    /// not revealed again from its first letter.
    func testStreamingRecycle() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!doc 4")
        self.send()
        self.app.waitForIdle(timeout: 60)
        settle()
        self.type("!doc 60")
        self.send()
        sleep(8)
        for _ in 0 ..< 6 {
            self.app.swipeDown()
        }
        self.shot("sr-00")
        sleep(2)
        for _ in 0 ..< 6 {
            self.app.swipeUp()
        }
        for index in 1 ... 8 {
            usleep(250_000)
            self.shot(String(format: "sr-%02d", index))
        }
    }

    /// A pinned chat on top, then the list scrolled and back, the search field collapsing and coming back: the list
    /// must settle (an inset that followed the collapsing field looped until the stack ran out).
    func testPinnedListScrolls() {
        self.launch([])
        self.point(0.5, 0.24).press(forDuration: 1.0)
        settle()
        let pin = self.app.descendants(matching: .any)["Pin"].firstMatch
        if pin.exists {
            pin.tap()
        } else {
            self.point(0.5, 0.97).tap()
        }
        sleep(2)
        self.app.terminate()
        self.launch([])
        settle()
        self.app.swipeUp()
        settle()
        self.app.swipeDown()
        settle()
        self.point(0.5, 0.14).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.11))
        settle()
        self.shot("pinscroll-0")
        XCTAssertEqual(self.app.state, .runningForeground)
        self.point(0.5, 0.24).press(forDuration: 1.0)
        settle()
        self.app.descendants(matching: .any)["Unpin"].firstMatch.tap()
        settle()
    }

    /// The share sheet from another app: Safari's Share, then tau's sheet with the chats as avatars, New Chat first; a
    /// chat picked, a comment, Send; the message arrives in the chat.
    func testShareExtension() {
        self.launch([])
        sleep(3)
        XCUIDevice.shared.press(.home)
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.launch()
        safari.open(URL(string: "https://example.com")!)
        sleep(4)
        self.shot("share-safari")
        print("BUTTONS", safari.buttons.allElementsBoundByIndex.map { "\($0.identifier)|\($0.label)" })
        let share = safari.buttons.matching(NSPredicate(format: "identifier == 'ShareButton' OR label == 'Share'")).firstMatch
        if share.exists {
            share.tap()
        } else {
            safari.buttons.matching(NSPredicate(format: "label CONTAINS 'More' OR identifier CONTAINS 'More'")).firstMatch.tap()
            settle()
            safari.descendants(matching: .any).matching(NSPredicate(format: "label == 'Share'")).firstMatch.tap()
        }
        sleep(2)
        self.shot("share-0-sheet")
        let tau = safari.descendants(matching: .any).matching(NSPredicate(format: "label == 'tau'")).firstMatch
        if !tau.waitForExistence(timeout: 3.0) {
            safari.swipeLeft()
        }
        safari.descendants(matching: .any).matching(NSPredicate(format: "label == 'tau'")).firstMatch.tap()
        sleep(3)
        self.shot("share-1-tau")
        // New Chat and the first chat, a comment, Send.
        safari.descendants(matching: .any).matching(NSPredicate(format: "label == 'New Chat'")).firstMatch.tap()
        settle()
        safari.coordinate(withNormalizedOffset: CGVector(dx: 0.32, dy: 0.27)).tap()
        settle()
        safari.descendants(matching: .textView).firstMatch.tap()
        safari.typeText("read this page")
        settle()
        self.shot("share-2-picked")
        safari.descendants(matching: .any)["Send"].firstMatch.tap()
        sleep(4)
        self.shot("share-3-sent")
        self.app.activate()
        sleep(3)
        self.shot("share-4-list")
    }

    /// A chat is open: its state element is there. `chatState` reads the element's value too, which fails the test
    /// when a chat on its way out takes the element between finding and reading it.
    private var inChat: Bool {
        return self.app.descendants(matching: .any)["chatState"].firstMatch.exists
    }

    /// A new chat, a message, and back with a swipe from the screen's edge while the answer is placed, waited for and
    /// streamed: the chat leaves, and the answer goes on, without a crash.
    func testSwipeBackWhileAnswering() {
        let rounds: [(text: String, delay: useconds_t)] = [("!doc 20", 0), ("~3 swipe", 300_000), ("!doc 20", 1_500_000), ("!doc 20", 4_000_000), ("~1 swipe", 900_000), ("!doc 20", 2_500_000)]
        for (round, (text, delay)) in rounds.enumerated() {
            // A new chat each time, without the list's bar, where the last answer's notification comes down.
            self.launch(["-newChat", "YES"])
            self.focusInput()
            self.type(text)
            self.send()
            usleep(delay)
            // The interactive pop: from the left edge, slowly, as a thumb does.
            self.point(0.0, 0.5).press(forDuration: 0.05, thenDragTo: self.point(0.75, 0.52), withVelocity: .slow, thenHoldForDuration: 0.0)
            settle()
            self.shot("swipe-back-\(round)")
            XCTAssertEqual(self.app.state, .runningForeground, "round \(round): still running")
            XCTAssertTrue(waitUntil(5.0) { !self.inChat }, "round \(round): back in the list")
            // The answer goes on in the list's row meanwhile.
            sleep(1)
            XCTAssertEqual(self.app.state, .runningForeground, "round \(round): still running in the list")
        }
    }

    /// Back while the answer streams, and the chat again from its notification once the answer is done: the chat
    /// opens with it. The phone kept the live document the chat last had while the answer's entry still
    /// came, and the streaming answer stood beside the finished one under its ID, which crashed the list.
    func testReopenAfterAnswer() {
        for (round, delay) in [useconds_t(4_000_000), 1_500_000, 1_500_000, 500_000].enumerated() {
            self.launch(["-newChat", "YES"])
            self.focusInput()
            self.type("!doc 20")
            self.send()
            usleep(delay)
            self.point(0.0, 0.5).press(forDuration: 0.05, thenDragTo: self.point(0.75, 0.52), withVelocity: .slow, thenHoldForDuration: 0.0)
            XCTAssertTrue(waitUntil(5.0) { !self.inChat }, "round \(round): back in the list")
            // The answer's notification, at the top, once it is done.
            XCTAssertTrue(waitUntil(40.0) {
                self.point(0.5, 0.098).tap()
                return self.inChat
            }, "round \(round): opened from the notification")
            settle()
            sleep(2)
            self.shot("reopen-\(round)")
            XCTAssertEqual(self.app.state, .runningForeground, "round \(round): still running")
        }
    }

    /// The server restarts while the answer streams: durable commits what was written as an aborted message and asks
    /// again under the same generation task. The new attempt streams in its place (not hidden behind the aborted one,
    /// nor beside it under its row IDs) and ends as the answer.
    func testServerRestartMidAnswer() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!doc 12")
        self.send()
        XCTAssertTrue(self.app.waitForBusy())
        sleep(3)
        self.server("stop")
        sleep(1)
        self.server("start")
        // Streaming again once the chat has reconnected: the answer grows.
        let answer = self.app.descendants(matching: .any).matching(identifier: "assistantMessage").firstMatch
        XCTAssertTrue(waitUntil(20) { self.app.chatState == "busy" && answer.exists }, "working again")
        let before = answer.exists ? answer.label.count : 0
        let resumed = waitUntil(20) { self.app.chatState == "busy" && answer.exists && answer.label.count > before }
        self.shot("restart-0-resumed")
        XCTAssertTrue(self.app.waitForIdle(timeout: 90))
        settle()
        self.shot("restart-1-done")
        XCTAssertEqual(self.app.state, .runningForeground)
        XCTAssertTrue(resumed, "the new attempt streams")
    }

    /// A message with a tau:// link to a message the phone has (its chat loaded): the card takes its words while the
    /// rows are made, when sent, opened, and previewed from the list; a reload from inside the chat's update crashed
    /// the list.
    func testLinkToLoadedMessage() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("linked words")
        self.send()
        self.app.waitForIdle()
        settle()
        self.pressMessage("linked words")
        settle()
        let copyLink = self.app.descendants(matching: .any)["Copy Link"].firstMatch
        XCTAssertTrue(copyLink.waitForExistence(timeout: 3), "the message's Copy Link")
        copyLink.tap()
        settle()
        // New Chat in the bar: over this chat, which stays loaded.
        self.point(0.775, 0.097).tap()
        settle()
        self.focusInput()
        self.app.textViews.firstMatch.press(forDuration: 1.0)
        let paste = self.app.menuItems["Paste"].firstMatch
        XCTAssertTrue(paste.waitForExistence(timeout: 3), "Paste")
        paste.tap()
        self.type(" see")
        self.send()
        self.app.waitForIdle()
        settle()
        self.shot("linkref-0-sent")
        XCTAssertEqual(self.app.state, .runningForeground, "sent")
        let card = self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'linked words'")).firstMatch
        XCTAssertTrue(card.exists, "the card has the linked message's words")
        // Back to the list (through the first chat), then the chat again, and its preview.
        self.point(0.1, 0.097).tap()
        settle()
        self.point(0.1, 0.097).tap()
        settle()
        self.point(0.5, 0.24).tap()
        self.app.waitForChat()
        settle()
        self.shot("linkref-1-opened")
        XCTAssertEqual(self.app.state, .runningForeground, "opened")
        self.point(0.1, 0.097).tap()
        settle()
        self.point(0.5, 0.24).press(forDuration: 1.0)
        settle()
        self.shot("linkref-2-preview")
        XCTAssertEqual(self.app.state, .runningForeground, "previewed")
    }

    /// Stop while the model still writes a tool call: the call never runs, and its card says it stopped instead of
    /// spinning (and a subagent's ticking) for good.
    func testStopDuringToolCall() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("!longcall 300")
        self.send()
        let card = self.app.descendants(matching: .any).matching(identifier: "toolCard").firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 10), "the call being written")
        sleep(1)
        self.shot("stopcall-0-writing")
        self.app.buttons["stop"].firstMatch.tap()
        XCTAssertTrue(self.app.waitForIdle())
        settle()
        self.shot("stopcall-1-stopped")
        XCTAssertEqual(card.value as? String, "stopped")
        sleep(3)
        XCTAssertEqual(card.value as? String, "stopped", "still")
    }

    /// The chat's own run is done and its subagent works: its row in the list has the typing dots.
    func testListDotsForSubagent() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        self.type("& slowpoke: $ sleep 30 && echo done")
        self.send()
        sleep(5)
        self.point(0.1, 0.08).tap()
        settle()
        self.shot("subdots-0-list")
        XCTAssertTrue(self.app.descendants(matching: .any)["chatWorking"].firstMatch.exists, "the dots while only the subagent works")
    }

    /// A command's long output: the expanded card shows its last lines and Show All, which opens the whole of it in a
    /// screen of its own that scrolls and selects; back is the chat.
    func testToolShowAll() {
        for theme in ["dark", "day"] {
            self.launch(["-newChat", "YES", "-theme", theme])
            self.focusInput()
            self.type("$ seq 1 450")
            self.send()
            let idle = self.app.waitForIdle(timeout: 90)
            self.shot("showall-\(theme)-sent")
            XCTAssertTrue(idle)
            settle()
            let card = self.app.descendants(matching: .any).matching(identifier: "toolCard").firstMatch
            let height = self.app.frame.height
            // Above the answer, which says the output again: its title in view, then a tap expands it.
            for _ in 0 ..< 40 where !card.exists || card.frame.minY < 120.0 {
                self.app.swipeDown()
            }
            XCTAssertTrue(card.exists)
            self.app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: card.frame.minX + 40.0, dy: card.frame.minY + 14.0)).tap()
            settle()
            settle()
            self.shot("showall-\(theme)-0-expanded")
            // Its end in view: Show All.
            for _ in 0 ..< 40 where card.frame.maxY > height - 160.0 {
                self.app.swipeUp(velocity: .slow)
            }
            settle()
            self.shot("showall-\(theme)-1-end")
            self.app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: card.frame.minX + 40.0, dy: card.frame.maxY - 14.0)).tap()
            settle()
            let text = self.app.textViews["toolText"].firstMatch
            XCTAssertTrue(text.waitForExistence(timeout: 5), "the viewer")
            XCTAssertTrue((text.value as? String ?? "").contains("\n450"), "all of the output")
            XCTAssertTrue((text.value as? String ?? "").contains("$ seq 1 450\n1\n"), "from its first line")
            self.shot("showall-\(theme)-2-viewer")
            for _ in 0 ..< 3 {
                text.swipeUp()
            }
            settle()
            self.shot("showall-\(theme)-3-scrolled")
            // Back, with a swipe from the edge.
            self.point(0.0, 0.5).press(forDuration: 0.05, thenDragTo: self.point(0.8, 0.5))
            settle()
            XCTAssertTrue(self.inChat, "back in the chat")
            XCTAssertFalse(text.exists)
            self.shot("showall-\(theme)-4-back")
        }
    }

    /// Compaction from start to end (docs/compaction.md): the pill at the bottom while it runs, which turns into the
    /// card in place when the summary goes in; idle, the title says compacting. Asked for while the agent works: the
    /// title says working, and the summary goes in at the run's next step, or a note says it was not used.
    func testCompactionCard() {
        self.launch(["-newChat", "YES"])
        self.focusInput()
        for text in ["one two three four five six seven", "eight nine ten eleven twelve", "thirteen fourteen fifteen"] {
            self.type(text)
            self.send()
            self.app.waitForIdle()
        }
        settle()
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Compact Context"].firstMatch.tap()
        let pill = self.app.descendants(matching: .any).matching(identifier: "compactionPill").firstMatch
        XCTAssertTrue(pill.waitForExistence(timeout: 5), "the pill from the start")
        usleep(1_200_000)
        self.shot("cc-0-idle-running")
        let card = self.app.descendants(matching: .any).matching(identifier: "compactionCard").firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 15), "the card when the summary is in")
        // Gone, once the list's removal animation (slower on a loaded Mac) is over.
        XCTAssertTrue(waitUntil(3.0) { !pill.exists }, "the pill turned into it")
        XCTAssertTrue(card.label.hasPrefix("Context compacted. At "), card.label)
        settle()
        self.shot("cc-1-idle-placed")
        // While the agent works.
        self.focusInput()
        self.type("$ sleep 14 && echo done")
        self.send()
        XCTAssertTrue(self.app.waitForBusy())
        settle()
        self.openChatMenu()
        settle()
        self.app.descendants(matching: .any)["Compact Context"].firstMatch.tap()
        usleep(1_500_000)
        self.shot("cc-2-midrun-running")
        // Summarized while the command still runs: it waits for the run's next step.
        let waiting = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'compactionPill' AND label BEGINSWITH 'Summary ready'")).firstMatch
        XCTAssertTrue(waiting.waitForExistence(timeout: 12), "waiting for the next step")
        settle()
        self.shot("cc-3-midrun-waiting")
        XCTAssertTrue(self.app.waitForIdle(timeout: 40))
        sleep(2)
        self.shot("cc-4-midrun-done")
        let cards = self.app.descendants(matching: .any).matching(identifier: "compactionCard").count
        let notes = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'compactionPill' AND label BEGINSWITH 'Compaction not used'")).count
        XCTAssertTrue(cards >= 2 || notes >= 1, "placed, or a note that it was not used (\(cards) cards, \(notes) notes)")
    }

    /// The chat list scrolled down stays where it is while chats move to the top: a chat further down that gets a
    /// message goes to the top, out of sight, and the rows on screen stay put. The list's diff told the list view
    /// that every row above the one that moved had moved too (its order was each row's position), so the rows on
    /// screen were taken out and put back, and the list lost its place: it jumped, to the top more often than not.
    func testListKeepsScroll() throws {
        let server = try DevServerClient(url: devServer)
        var ids: [Int] = []
        for index in 0 ..< 12 {
            let id = try server.request("conversation.create", ["title": "Keep \(index)"]).object("dialog")?.object("conversation")?.int("id") ?? -1
            XCTAssertGreaterThan(id, 0)
            ids.append(id)
            _ = try server.submit(id, "!burst row \(index)")
            usleep(150_000)
        }
        // Out of the list again, whatever happens (a failing XCUITest query stops the test, past a defer).
        self.addTeardownBlock {
            for id in ids {
                _ = try? server.request("conversation.mark", ["conversationId": id, "hidden": true])
            }
        }
        sleep(2)
        self.launch([])
        sleep(2)
        // Keep 11 to 8 above the screen's top, Keep 5 in its middle.
        self.point(0.5, 0.8).press(forDuration: 0.1, thenDragTo: self.point(0.5, 0.45), withVelocity: .slow, thenHoldForDuration: 0.5)
        sleep(2)
        let anchor = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'chatTitle' AND label == 'Keep 5'")).firstMatch
        XCTAssertTrue(anchor.waitForExistence(timeout: 5), "Keep 5 on screen")
        let before = anchor.frame
        self.shot("keep-0-scrolled")
        // Chats below it go to the top, one by one.
        for (step, index) in [1, 0, 2].enumerated() {
            _ = try server.submit(ids[index], "!burst again")
            sleep(2)
            self.shot("keep-\(step + 1)-moved")
            XCTAssertTrue(anchor.exists, "Keep 5 still there after Keep \(index) moved")
            XCTAssertEqual(anchor.frame.minY, before.minY, accuracy: 2.0, "Keep 5 where it was after Keep \(index) moved")
        }
    }

    /// tau's τ in Settings' header is in the accent, and follows it at once: yellow, then blue picked in Appearance.
    func testAvatarFollowsAccent() {
        self.launch(["-theme", "classic", "-accent", "yellow", "-tab", "settings"])
        self.addTeardownBlock { [weak self] in
            self?.resetAccent()
        }
        let avatar = self.app.descendants(matching: .any)["tauAvatar"].firstMatch
        XCTAssertTrue(avatar.waitForExistence(timeout: 5), "the τ in Settings' header")
        XCTAssertEqual(avatar.value as? String, "edb400", "yellow")
        self.app.descendants(matching: .any)["Appearance"].firstMatch.tap()
        let blue = self.app.descendants(matching: .any)["accent-blue"].firstMatch
        XCTAssertTrue(blue.waitForExistence(timeout: 5))
        blue.tap()
        settle()
        self.point(0.1, 0.08).tap()
        settle()
        XCTAssertEqual(avatar.value as? String, "0088ff", "blue, once picked")
    }

    /// For screenshots of the τ: TAU_SHOT_THEME and TAU_SHOT_ACCENT, Settings' header.
    func testShotAvatar() {
        let env = ProcessInfo.processInfo.environment
        self.launch(["-theme", env["TAU_SHOT_THEME"] ?? "classic", "-accent", env["TAU_SHOT_ACCENT"] ?? "pink", "-tab", "settings"])
        self.addTeardownBlock { [weak self] in
            self?.resetAccent()
        }
        sleep(1)
        self.shot("avatar-\(env["TAU_SHOT_THEME"] ?? "classic")-\(env["TAU_SHOT_ACCENT"] ?? "pink")")
    }

    /// The folder tabs made while a chat opened at launch covers the list: once back on the list, the selected tab's
    /// title (All) is drawn, not an empty lens.
    func testTabsAfterChatAtLaunch() throws {
        let url = ProcessInfo.processInfo.environment["TAU_CACHE_SERVER"] ?? "ws://127.0.0.1:7982"
        let second = try DevServerClient(url: url)
        let id = try second.request("conversation.create", ["title": "Second"]).object("dialog")?.object("conversation")?.int("id") ?? -1
        _ = try second.submit(id, "!burst hello")
        sleep(1)
        self.launch(["-server2.url", url, "-folders", "YES", "-openChat", "1"])
        self.point(0.1, 0.08).tap()
        sleep(3)
        self.shot("tabs-0-back")
        // White text in Tinted Night: bright pixels where All's title is, the first tab under the search field (the
        // tabs are not in the accessibility tree).
        let screenshot = XCUIScreen.main.screenshot().image
        let scale = screenshot.scale
        let size = screenshot.size
        let frame = CGRect(x: size.width * 0.08, y: size.height * 0.212, width: size.width * 0.24, height: size.height * 0.028)
        guard let cgImage = screenshot.cgImage?.cropping(to: CGRect(x: frame.minX * scale, y: frame.minY * scale, width: frame.width * scale, height: frame.height * scale)) else {
            return XCTFail("no screenshot")
        }
        let width = cgImage.width, height = cgImage.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
        var bright = 0
        for k in stride(from: 0, to: pixels.count, by: 4) where pixels[k] > 200 && pixels[k + 1] > 200 && pixels[k + 2] > 200 {
            bright += 1
        }
        XCTAssertGreaterThan(bright, 20, "All's title drawn in the selected tab")
    }

    /// tau's pink again, for the tests after.
    private func resetAccent() {
        self.app.terminate()
        self.app.launchArguments = ["-server.url", devServer, "-uiTesting", "YES", "-accent", "pink"]
        self.app.launch()
        sleep(1)
    }

    /// tau links' cards where the links are (docs/links.md "In a message"): after the block with the link, in its place
    /// when the block is the link alone, stacked after a block with several, one for a link written twice; the same in
    /// the user's messages. Answers are written beforehand (the dev model's /tmp/tau-dev-answers.json); each example is
    /// a chat of its own, shot in Tinted Night and Day with TAU_SHOT_LINKS.
    func testLinkCards() throws {
        let server = try DevServerClient(url: devServer)
        let prefix = String(server.serverId.prefix(8))
        XCTAssertEqual(prefix.count, 8, "the server's ID")
        var made: [Int] = []
        self.addTeardownBlock {
            for id in made {
                _ = try? server.request("conversation.mark", ["conversationId": id, "hidden": true])
            }
        }
        // The chats the links name, with something said in each: their cards' words.
        let linkedChats = [
            ("The list that jumped", "Why does the list jump to the top?", "Fixed: the list keeps its place while chats move to the top, and only a tap on the status bar scrolls it up."),
            ("Accent everywhere", "Why did my yellow turn pink?", "The night theme had its own accent. Now there is one, yours, in every theme."),
            ("τ in the accent", "Can the τ follow the accent?", "Done: Settings' τ is drawn from your accent, a lighter tint on top."),
            ("Folder tabs", "The All tab lost its title", "Fixed: the tabs are made again once the list is on screen, so All shows."),
        ]
        var answers = Dictionary(uniqueKeysWithValues: linkedChats.map { ($0.1, $0.2) })
        try JSONSerialization.data(withJSONObject: answers).write(to: URL(fileURLWithPath: "/tmp/tau-dev-answers.json"))
        var linked: [Int] = []
        for (title, question, _) in linkedChats {
            let id = try server.create(title)
            made.append(id)
            linked.append(id)
            _ = try server.submit(id, question)
            usleep(300_000)
        }
        sleep(2)
        let a = "tau://\(prefix)/\(linked[0])", b = "tau://\(prefix)/\(linked[1])", c = "tau://\(prefix)/\(linked[2])"
        let d = "tau://\(prefix)/\(linked[3])/\(try server.lastEntry(linked[3]))"
        // Each example: its chat's title, the user's message, the answer, and the answer's blocks.
        let examples: [(title: String, question: String, answer: String, blocks: String?)] = [
            ("Link alone", "Where did we fix the list jumping?", "We fixed it in this chat, with a test that moves rows while the list is scrolled:\n\n\(a)", "text card"),
            ("Inline link", "What happened to the accent?", "The accent now follows your choice in every theme, as [the accent chat](\(b)) explains. Nothing else changed in Appearance.\n\nThe Live Activity takes it too.", "text card text"),
            ("List of chats", "Which chats should I read?", "These three, in this order:\n\n1. The list that jumped: \(a)\n2. The accent that flipped: \(b)\n3. The τ that follows it: \(c)\n\nEach has its test.", "text card text card text card text"),
            ("Two links", "Which two go together?", "Read \(b) together with \(c): the second builds on the first.\n\nThe rest can wait.", "text card card text"),
            ("Repeated link", "Where do the tabs stand?", "The tabs are fixed, see \(d).\n\nIf they break again, the same message has what to check: \(d).", "text card text"),
            ("Markdown link alone", "And the folder tabs?", "Fixed as well:\n\n[The folder tabs fix](\(d))", "text card"),
            ("Your link and text", "Look at \(b), the accent flipped again", "I'll look at it.", nil),
            ("Your link alone", c, "Opening it.", nil),
        ]
        for example in examples {
            answers[example.question] = example.answer
        }
        try JSONSerialization.data(withJSONObject: answers).write(to: URL(fileURLWithPath: "/tmp/tau-dev-answers.json"))
        var chats: [Int] = []
        for example in examples {
            let id = try server.create(example.title)
            made.append(id)
            chats.append(id)
            _ = try server.submit(id, example.question)
            usleep(300_000)
        }
        sleep(3)
        let themes = ProcessInfo.processInfo.environment["TAU_SHOT_LINKS"] == nil ? ["dark"] : ["dark", "day"]
        for theme in themes {
            for (index, example) in examples.enumerated() {
                self.launch(["-theme", theme, "-openChat", "\(chats[index])"])
                sleep(2)
                if let blocks = example.blocks {
                    let answer = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'assistantMessage'")).firstMatch
                    _ = waitUntil(10.0) { answer.value as? String == blocks }
                }
                self.shot("cards-\(theme)-\(index + 1)-\(example.title.lowercased().replacingOccurrences(of: " ", with: "-"))")
                if let blocks = example.blocks {
                    let answer = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'assistantMessage'")).firstMatch
                    XCTAssertTrue(answer.waitForExistence(timeout: 5), example.title)
                    // Its cards once the phone has the chats (its list and its server's hello come after launch).
                    _ = waitUntil(10.0) { answer.value as? String == blocks }
                    XCTAssertEqual(answer.value as? String, blocks, example.title)
                }
            }
        }
    }

    /// A pressed link's highlight covers its text as laid out: all of "Mitchell Hashimoto's birthplace" (not up to its
    /// typeset apostrophe), and a card's lines, not wider or lower than them. `-pressLink` shows it pressed.
    func testLinkHighlight() throws {
        let server = try DevServerClient(url: devServer)
        let prefix = String(server.serverId.prefix(8))
        var made: [Int] = []
        self.addTeardownBlock {
            for id in made {
                _ = try? server.request("conversation.mark", ["conversationId": id, "hidden": true])
            }
        }
        let answers = [
            "Why did my yellow turn pink?": "The night theme had its own accent. Now there is one, yours, in every theme.",
            "Where was he born?": "",
        ]
        let linked = try server.create("Accent everywhere")
        made.append(linked)
        let answer = "See [Mitchell Hashimoto's birthplace](https://en.wikipedia.org/wiki/Mitchell_Hashimoto) for that, and the accent chat:\n\ntau://\(prefix)/\(linked)"
        var scripted = answers
        scripted["Where was he born?"] = answer
        try JSONSerialization.data(withJSONObject: scripted).write(to: URL(fileURLWithPath: "/tmp/tau-dev-answers.json"))
        _ = try server.submit(linked, "Why did my yellow turn pink?")
        sleep(1)
        let chat = try server.create("Highlights")
        made.append(chat)
        _ = try server.submit(chat, "Where was he born?")
        sleep(2)
        for theme in ["dark", "day"] {
            for (name, words) in [("link", "Mitchell"), ("card", "night theme had")] {
                self.launch(["-theme", theme, "-openChat", "\(chat)", "-pressLink", words])
                let message = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'assistantMessage' AND value CONTAINS 'highlight'")).firstMatch
                XCTAssertTrue(message.waitForExistence(timeout: 8), "\(name) pressed")
                settle()
                self.shot("highlight-\(theme)-\(name)")
                let value = message.value as? String ?? ""
                XCTAssertTrue(value.hasSuffix("; highlight covers its text"), "\(name), \(theme): \(value)")
            }
        }
    }

    /// The accent picked is the app's in every theme: with Auto-Night following the phone, the night theme of a
    /// phone in dark mode has it too, not tau's pink.
    func testAccentFollowsNight() {
        self.launch(["-theme", "classic", "-appearance", "YES"])
        self.addTeardownBlock { [weak self] in
            self?.resetAccent()
        }
        self.app.descendants(matching: .any)["System"].firstMatch.tap()
        let yellow = self.app.descendants(matching: .any)["accent-yellow"].firstMatch
        XCTAssertTrue(yellow.waitForExistence(timeout: 5))
        yellow.tap()
        settle()
        self.shot("accent-0-light")
        XCTAssertTrue(yellow.isSelected, "yellow, picked")
        // Again with the phone in dark mode (and without -theme, which turns Auto-Night off).
        self.app.terminate()
        self.app.launchArguments = ["-server.url", devServer, "-uiTesting", "YES", "-appearance", "YES", "-systemStyle", "dark"]
        self.app.launch()
        XCTAssertTrue(self.app.descendants(matching: .any)["accent-white"].firstMatch.waitForExistence(timeout: 10), "the night theme, which alone has white")
        settle()
        self.shot("accent-1-dark")
        let selected = self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'accent-' AND selected == true")).firstMatch
        XCTAssertEqual(selected.identifier, "accent-yellow", "the night theme keeps the accent picked")
    }
}

/// The dev server's protocol from the test runner itself (docs/protocol.md): to change chats while the app shows them.
final class DevServerClient {
    private let task: URLSessionWebSocketTask
    private var nextId = 1
    /// The server's ID, whose first eight characters name it in tau links.
    private(set) var serverId = ""

    init(url: String) throws {
        self.task = URLSession.shared.webSocketTask(with: URL(string: url)!)
        self.task.resume()
        self.serverId = try self.request("hello", ["protocol": 1])["serverId"] as? String ?? ""
    }

    /// A new chat with `title`; its ID.
    func create(_ title: String) throws -> Int {
        return try self.request("conversation.create", ["title": title]).object("dialog")?.object("conversation")?.int("id") ?? -1
    }

    /// The ID of the chat's newest entry.
    func lastEntry(_ id: Int) throws -> Int {
        let entries = try self.request("conversation.history", ["conversationId": id, "limit": 5])["entries"] as? [[String: Any]] ?? []
        return entries.last?["id"] as? Int ?? -1
    }

    /// What the chat's newest entry says.
    func lastText(_ id: Int) throws -> String {
        let entry = (try self.request("conversation.history", ["conversationId": id, "limit": 1])["entries"] as? [[String: Any]])?.last
        let message = (entry?["model"] as? [[String: Any]])?.first
        return (message?["content"] as? [[String: Any]] ?? []).compactMap { $0["text"] as? String }.joined()
    }

    deinit {
        self.task.cancel(with: .goingAway, reason: nil)
    }

    func submit(_ id: Int, _ text: String) throws -> [String: Any] {
        return try self.request("conversation.submit", ["conversationId": id, "requestId": UUID().uuidString, "content": text])
    }

    /// One request and its result; events on the way are skipped.
    @discardableResult
    func request(_ method: String, _ params: [String: Any]) throws -> [String: Any] {
        let id = self.nextId
        self.nextId += 1
        let data = try JSONSerialization.data(withJSONObject: ["id": id, "method": method, "params": params])
        try self.wait { done in self.task.send(.string(String(decoding: data, as: UTF8.self))) { done($0) } }
        while true {
            var message: URLSessionWebSocketTask.Message?
            try self.wait { done in
                self.task.receive { result in
                    switch result {
                    case let .success(value):
                        message = value
                        done(nil)
                    case let .failure(error):
                        done(error)
                    }
                }
            }
            var text = ""
            switch message {
            case let .string(value)?:
                text = value
            case let .data(value)?:
                text = String(decoding: value, as: UTF8.self)
            default:
                break
            }
            guard let object = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any], object["id"] as? Int == id else {
                continue
            }
            if let error = object["error"] {
                throw NSError(domain: "DevServerClient", code: 1, userInfo: [NSLocalizedDescriptionKey: "\(method): \(error)"])
            }
            return object["result"] as? [String: Any] ?? [:]
        }
    }

    private func wait(_ body: (@escaping (Error?) -> Void) -> Void) throws {
        let semaphore = DispatchSemaphore(value: 0)
        var failure: Error?
        body { error in
            failure = error
            semaphore.signal()
        }
        if semaphore.wait(timeout: .now() + 15) == .timedOut {
            throw NSError(domain: "DevServerClient", code: 2, userInfo: [NSLocalizedDescriptionKey: "timed out"])
        }
        if let failure {
            throw failure
        }
    }
}

private extension Dictionary where Key == String, Value == Any {
    func object(_ key: String) -> [String: Any]? {
        return self[key] as? [String: Any]
    }

    func int(_ key: String) -> Int? {
        return self[key] as? Int
    }
}

