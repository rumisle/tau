import XCTest

/// Channels' text on the phone (Tau/Server/ConversationReplica.swift `ChannelText`, `ChannelDelivery`; docs/channels.md).
final class ChannelTests: XCTestCase {
    func testMentionsAreConversationsNotInsideAWord() {
        XCTAssertEqual(ChannelText.mentioned("@12 and @7, not me@5.dev, @6x or @x6"), [12, 7])
    }

    func testMentionsReadAsTheTitlesTheMessageKept() {
        let named: [JSONObject] = [["conversationId": 12, "title": "Fix the build"], ["conversationId": 7]]
        XCTAssertEqual(ChannelText.withTitles("@12 look, @7 too, @9 not named", named: named), "@Fix the build look, @7 too, @9 not named")
        XCTAssertEqual(ChannelText.withTitles("@12 alone", named: []), "@12 alone")
    }

    func testMentionsLinkToTheChatsByTheirTitles() {
        let titles = [12: "Fix [the] build", 7: "Docs"]
        let linked = ChannelText.linked("@12 look, @7 too, @9 unknown, me@12.dev, `@7` as written", title: { titles[$0] }, link: { "tau://abc/\($0)?mention=1" })
        XCTAssertEqual(linked, "[@Fix \\[the\\] build](tau://abc/12?mention=1) look, [@Docs](tau://abc/7?mention=1) too, @9 unknown, me@12.dev, `@7` as written")
    }

    func testACallSaysWhatCameOfIt() {
        XCTAssertEqual(ChannelText.call(["action": "say", "channel": "#tau", "text": "hi"]), ChannelCard(kind: .said, channel: "tau", text: "hi"))
        XCTAssertEqual(ChannelText.call(["action": "join", "channel": "lab"]).kind, .joined)
        XCTAssertEqual(ChannelText.state(["action": "say", "recipients": 3, "woken": [12]]), "to 3 members, woke 1")
        XCTAssertEqual(ChannelText.state(["action": "say", "recipients": 1]), "to 1 member")
        XCTAssertEqual(ChannelText.state(["action": "say", "recipients": 0]), "no one else here yet")
        XCTAssertEqual(ChannelText.state(["action": "join", "members": [1, 2, 3, 4]]), "4 members")
        XCTAssertEqual(ChannelText.state(["action": "join", "members": [1]]), "the first here")
        XCTAssertEqual(ChannelText.state(["action": "join", "members": [1, 2], "quiet": true]), "quietly, 2 members")
        XCTAssertEqual(ChannelText.state(["action": "say", "recipients": 0, "skipped": 1]), "to no one")
        XCTAssertNil(ChannelText.state(["action": "leave"]))
    }

    func testADeliveryReadsAsWhoSaidWhatWhere() {
        let delivery = ChannelDelivery("<tau:channel name=\"#tau\" from=\"812\" title=\"Fix &quot;the&quot; build\" link=\"tau://a/1/2\">\n@9 ready\n</tau:channel>")
        XCTAssertEqual(delivery?.channel, "tau")
        XCTAssertEqual(delivery?.sender, "Fix \"the\" build")
        XCTAssertEqual(delivery?.text, "@9 ready")
        XCTAssertEqual(ChannelDelivery("<tau:channel name=\"#tau\" from=\"user\" link=\"x\">\nstop\n</tau:channel>")?.sender, "You")
        XCTAssertNil(ChannelDelivery("hello"))
    }
}
