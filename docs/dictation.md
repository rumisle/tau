# Dictation

Speech to text in the composer (`ios/Tau/Chat/ChatInputPanelNode.swift`), through Aqua Voice
(`ios/Tau/Chat/AquaDictation.swift`).

## The composer

Laid out as Telegram's iOS 26 ChatTextInputPanelNode, with the text in it: the attachment button, then the field to
the screen's edge. At the field's end:

- **The microphone**, where Telegram keeps the sticker button (an accessory button: 32 pt, 4 pt from the end), always
  there: tapped, it listens until tapped again; held, while the finger is down (Telegram's hold-to-record). While it
  listens it is a disc in the accent color, in its own place, with Telegram's recording blob (AudioBlob's VoiceBlobView,
  set up as ChatTextInputMediaRecordingButton sets it up) moving around it with the microphone's level; the blob is over
  the field, not in its glass, so it is not clipped. Nothing else changes: Send stays beside it.
- **The action button** after it, Telegram's `sendActionButtons`: a 40 by 34 pt capsule in the accent color, in a 46 by
  40 pt box. **Send** once there is text (long-pressed, the send menu), **Stop** while the agent works on an empty
  field; with neither, no button.

The button comes in with Telegram's `updateActionButtons`: scaled up from 0.001 at the field's edge, faded in over
0.2 s and unblurred from 4 pt over 0.18 s, the send arrow coming from 22 pt left and 18 pt below. It leaves the same
way back, showing what it was. Between Send and Stop the icons trade places with a scale. The microphone moves aside for
the button as Telegram's accessory buttons move for Send, and the text keeps clear of both.

**Words being said are text on its way.** The field treats them as text already in it, only not there yet:

- **Their place**: a token at the cursor (or at the end when the field is not being edited), in a character of its
  own (an attachment, `voiceTokenKey`) so the text makes room for it and the cursor sits after it, as after typed
  words. Anything put in meanwhile, such as a quote, goes after it, and the words land before it
  (`VoiceTokenView`). The token springs in as Telegram's typing indicators do, a capsule of five bars that follow the
  microphone's level in the accent color.
- **Stop is immediate**: the microphone turns off and the disc is the microphone again at once, dimmed while the last
  words are on their way (it starts no new stretch then). The same bars settle into a small gray wave: one set of bars
  throughout, each easing toward its height every frame, so listening turns into waiting without a cut.
- **The words** replace the token with a cross-fade (0.25 s), the token going as they come. With Show Words While
  Speaking on they come as they are heard, lighter until fixed; a stretch fixed while still listening is followed by
  the next words' token. Off (the default) they all come about a second after Stop.
- **Send shows as soon as listening starts**, also while the agent works (it would be Stop on an empty field), as it
  does once there is text. Pressed while listening or waiting, it stops listening and sends the words as soon as they
  are in; meanwhile a ring turns around it. Pressed again, it waits no more, and the words come into the field.
- **The field is not edited** while words are on their way: their place must stay where it is. It is not grayed out,
  since it is busy, not off; the cursor hides, and the token says why.

Dictation that cannot listen says why in a toast (no microphone access, no sign-in in the build, a connection that
failed with nothing heard, no text in time after Stop); nothing is sent then, and the field keeps what it has.

**Undo** (shake, three fingers, or ⌘Z) takes a dictation out in one step, the space before it too, and Redo puts it
back, if the text is still where dictation left it. The words while listening are written past the field's undo
manager, each replacing the last; the final text registers the one step, from before the dictation to its text, so
the typing before it undoes as it would have. Sending or replacing the field drops the step.

## Aqua Voice

Aqua's realtime API. Unofficial: it can change without notice.

- `wss://realtime.aquavoice.com?token=<JWT>`, then a `start` message as Aqua's macOS client (0.22.38) builds it
  (16 kHz, `pcm_s16le`, `streaming`, the model, language, dictionary and replacements; in `metadata` the version,
  `activation_mode` `push_to_talk` when held or `hands_free` when tapped, and `dictation_experience` `real_time` or
  `instant`), then `ready`.
- Audio as binary frames of 100 ms (3200 bytes of 16 kHz mono 16-bit PCM), each behind an 8-byte header: type 1,
  0, the frame number and 0 as big-endian 16-bit, and the size in KB.
- `document_update`'s `display_text_annotated` is the whole text so far, in segments `{ text, type }`. Aqua's app
  reads it with `displayTextToString(segments, includeUnprocessed = true)`: the texts joined, but `deleted` (words the
  model took back) and, with `false`, `unprocessed` (heard, not yet cleaned up); it pastes the first, as tau puts in the
  field. The other types (`normal`, `active`, `locked`, `consumed`, `out_of_window`) only style its live transcript. Not `wet_text`: that is only the current window, about half a minute, which starts over
  with a new `snapshot_id`, so a long dictation read from it lost everything before its last stretch. The update
  marked `final` after `stop_request { total_audio_chunks }` ends it.
- The microphone (AVAudioEngine, converted to 16 kHz) is captured from the tap on: what comes before `ready` is kept
  and sent then. Stopping sends `stop_request`, streaming after a second of silence (at once: paced, it only held the
  text back a second more); the final text comes about 1.1 s later streaming, 0.5 s without, however long the
  dictation (measured to a minute and a half: the server works through the audio as it comes in either mode).
  Streaming, after 8 s the last text heard is kept; without, nothing was heard before the final, so it gets 15 s and
  then a toast. Aqua's app sends no silence (it waits up to 2 s for its audio to go out, then `stop_request`); tau's
  second matters only when the streaming model's last word ends right at Stop.
- `session_duration` comes every 5 s with `status: "info"` (and `max_minutes: 10`); `"warning"` near the end, then
  `"expired"` or `"shutdown"`, on which the app stops as if Stop were tapped, asking for the final text, as Aqua's
  does. Streaming, speech itself must go at its pace: the server, sent a recording at once, gives nothing. Without
  streaming it takes a recording at once (the final then about 1 s after for 8 s of speech, 4 s for 100 s).

### Streaming or not

`streaming` in `start` picks one of two ways the server listens; the rest of the protocol is the same, the text
in `document_update` either way. Aqua's app (0.22) streams ("Realtime Mode", a Max plan feature, the entitlement
`streaming_dictation`) only when its setting is Always, or Default and dictation is hands-free, and never with
Auto-Detect; held, it does not. tau has its own switch, Show Words While Speaking, off by default.

- **Streaming**: a fast streaming model writes words as they are heard (`raw_text`), and a language model cleans
  them up into `display_text_annotated`, the last time after `stop_request`.
- **Not streaming**: one empty update at the start, then nothing until the final, whose `raw_text` is already
  close to the finished text: recognized from the whole recording.

Measured with `say` on the same clips (December 2026): streaming in English heard "High Martin … crashing with an
error in the VLM worker" for "Hi Martin … an OOM error in the vLLM worker", which the cleanup happened to repair;
streaming a Chinese sentence with Auto-Detect heard "The can" until the final; without streaming every clip was
right from the start, in English, Mandarin and with Auto-Detect. The final cleanup also drops a repeated passage
as a restart ("start over"), in both modes: a recording that says the same paragraph four times comes back with
three.

### Models

Aqua's app offers Whisper and "Avalon 1.5", which it sends as `avalon-v1.1`, its default and the only model it sends
for an account that is not staff (the picker is staff-only). Its code also knows `avalon`, `avalon-lite`,
`avalon-lite-llm` (offline and Windows), `parakeet` (on-device) and a staff preview. The realtime server takes any
name, a made-up one included, without an error. `avalon-2` is the model of Aqua's paid API
(`api.aquavoice.com/v1`, per-hour billing), where `avalon-v1.5` is its deprecated name; the API shows it as Avalon
1.5 too.
- Aqua writes Chinese with a space between words; the spaces between two Chinese characters are taken out.

## Settings > Dictation

Dictation is off until a provider is chosen, and off, the composer has no microphone. Providers are
`DictationProvider` cases, each with its engine (`ios/Tau/Chat/Dictation.swift`); there is one, Aqua Voice.

For Aqua Voice:

- **Session Key.** Aqua has no API keys; tau listens with the session of the user's own account: the JWT Aqua's app
  signs in with (its localStorage `token`, valid about a thousand days). The user pastes it in an alert, which keeps
  it only if it is a JWT with a `user_id` and not expired, in this iPhone's keychain (`AfterFirstUnlockThisDeviceOnly`).
  The row shows until when it is valid, Not Set or Expired; without a valid key the microphone says where to add one.
- **Copy Command for Mac** copies a command that, run in Terminal on a Mac where Aqua Voice is signed in, finds the key
  in the app's LevelDB local storage and copies it (Universal Clipboard brings it to the iPhone):

  ```sh
  k=$(grep -rahoE 'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}' ~/Library/Application\ Support/Aqua\ Voice/Local\ Storage/leveldb 2>/dev/null | tail -n 1); [ -n "$k" ] && printf %s "$k" | pbcopy && echo 'Aqua session key copied' || echo 'No Aqua Voice sign-in on this Mac'
  ```
- **Language** (Aqua's codes: Auto-Detect, `en`, `cmn`, `yue`, `ja`, `ko`, `de`, `fr`, `es`, `ru`) and **Model**
  (Avalon 1.5, `avalon-v1.1`, Aqua's default; Whisper, `whisper`), on the phone; Auto-Detect and Avalon 1.5 until
  changed. A model tau no longer offers (`avalon-v1.5`, from earlier builds) is read as the default.
- **Show Words While Speaking** (`dictation.aqua.streaming`), off until turned on: streaming or not, above.

Nothing of the user's is in the build or the repository.

## Testing

`-mockDictation YES` (and the mock store, unless `-mockDictation NO`) uses the stand-in engine, with the microphone shown whatever the setting, which "hears" a sentence
a word at a time, or with `-dictation.aqua.streaming NO` gives it all at Stop. `-dictationFile <16 kHz mono WAV>` sends a file to Aqua instead of the microphone, at the pace of
speech, for trying the connection on the simulator (`say -o f.wav --data-format=LEI16@16000 "…"`). UI tests:
`testDictation` (streaming), `testDictationWithoutStreaming` (and Undo and Redo, by ⌘Z).
