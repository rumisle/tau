// Whether text can be read on a colour, by APCA (0.0.98G), which weighs light on dark as eyes do. The iPhone app and pi
// measure the same way.

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => (Number.parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.4);
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  return y > 0.022 ? y : y + (0.022 - y) ** 1.414;
};
/** 0 to about 106. Text to read needs 60, better 75. */
export function contrast(ink: string, ground: string): number {
  const [text, back] = [luminance(ink), luminance(ground)];
  const by = back > text ? (back ** 0.56 - text ** 0.57) * 1.14 : (text ** 0.62 - back ** 0.65) * 1.14;
  return by < 0.1 ? 0 : (by - 0.027) * 100;
}
/** The one of `inks` that reads best on `ground`: white or black, if none are given. Colours as "#rrggbb". */
export const inkOn = (ground: string, inks: string[] = ["#ffffff", "#1d1d1f"]) => inks.reduce((a, b) => (contrast(b, ground) > contrast(a, ground) ? b : a));
