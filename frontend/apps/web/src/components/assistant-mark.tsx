import icon from "./assistant-icon.png";

/** The chat assistant's keyhole mark. Imported (not from /public) so it is served with the build's static files. */
export function AssistantMark() {
  return <img src={icon.src} alt="" aria-hidden width={128} height={128} />;
}
