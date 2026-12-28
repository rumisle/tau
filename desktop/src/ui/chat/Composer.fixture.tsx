import { mount, Text, View } from "nsh";
import { said } from "../../notice";
import { addServer } from "../../server/link";
import * as S from "../../state";
import { Composer } from "./Composer";

addServer({ origin: "http://here", token: "" });
const views = ["tau:here:5", "tau:gone:5"];
S.know(...views.map((id) => ({ id, kind: "chat" as const, title: id, detail: "" })));

mount(() => (
  <View class="flex-1">
    <Each of={views}>{(v) => <View testID={v()} style={{ height: 200 }}><Composer view={v()} focused={false} onSend={() => {}} /></View>}</Each>
    <Text testID="said">{said()?.text ?? ""}</Text>
  </View>
));
