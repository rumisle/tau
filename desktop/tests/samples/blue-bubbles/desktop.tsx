import { View } from "nsh";
import { extension } from "tau";
import { CHAT } from "tau/look";
import { Bubble } from "extensions/chat";

export default extension((tau) => {
  tau.draw(Bubble, (props) => (
    <View style={{ borderRadius: CHAT.bubble.radius, borderCurve: "continuous", backgroundColor: "#0a84ff", paddingHorizontal: CHAT.bubble.text, paddingVertical: CHAT.bubble.above }}>
      <props.Words ink="#ffffff" />
    </View>
  ));
});
