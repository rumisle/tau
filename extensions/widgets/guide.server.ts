/** What the agent reads before it writes its first one. */
export const GUIDE = `A widget is one HTML page of your own, shown in a sandboxed frame. Write what goes into the body, with <style> and <script> as needed. It is alone in its frame: it can't fetch, and only tau.state is kept. Scripts, styles, fonts and images may come from https addresses, such as a chart library from a CDN. Put data it shows into the page or its state.

Look: it already has the app's font, colours, background and margins, light and dark. Use var(--text), var(--quiet), var(--accent), var(--line), var(--card) and var(--ground) rather than fixed colours. The pane is often narrow (from 320 px) and can be resized.

tau.state is one JSON object, kept across versions and restarts, and shared live by every device that has the widget open and by you:
  tau.state.watch((state) => draw(state))   runs at once and after every change, by anyone. Draw everything from it.
  tau.state.value                           what it is now, a copy, for a click: tau.send(tau.state.value.done)
  tau.state.change((state) => { state.done ??= {}; state.done[id] = true })   changes what it is given. Shown at once.
It starts as {}: read each key with a default. Keep collections as objects by ID, not arrays: two devices can then change different entries at once. An array is replaced whole. What only one screen cares about, such as an open tab, goes in a plain variable.

tau.send(value) says something in this chat as the user, JSON or text, and starts you on it. It works only from a click or a key press. Give it a button that says so, such as "Send to tau".

Example:
<h2>Packing</h2><div id="list"></div>
<script>
  const items = { umbrella: "Umbrella", charger: "Charger" };
  tau.state.watch(({ packed = {} }) => {
    list.innerHTML = Object.entries(items).map(([id, name]) => \`<label><input type="checkbox" value="\${id}" \${packed[id] ? "checked" : ""}> \${name}</label><br>\`).join("");
  });
  list.onchange = (e) => tau.state.change((s) => { s.packed ??= {}; s.packed[e.target.value] = e.target.checked; });
</script>

Put starting data in with change_state after making it, or keep it in the page. After the user has opened it, read_state also tells of errors the page hit.`;
