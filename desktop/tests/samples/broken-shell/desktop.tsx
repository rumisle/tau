import { extension, shells } from "tau";

export default extension((tau) => {
  tau.add(shells, {
    Draw: () => {
      throw new Error("This one never works.");
    },
  });
});
