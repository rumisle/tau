import { extension, settingsPages, setupSteps } from "tau";
import { modelless } from "tau/models";
import { Accounts } from "./Accounts";
import { SignIn } from "./SignIn";
import { followAccounts } from "./state";

export default extension((tau) => {
  followAccounts();
  tau.add(setupSteps, { id: "model", order: 1, wanted: modelless, again: true, Draw: (props) => <SignIn focused={props.focused} onLater={props.onNext} /> });
  tau.add(settingsPages, { title: "Accounts", icon: "users", tint: ["#59d08c", "#1f9f56"], of: "server", order: 1, finds: ["Add Account", "Sign In", "Plan Limits", "API Keys"], Draw: () => <Accounts /> });
});
