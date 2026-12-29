import icon from "./assistant-icon.png";

/** The chat assistant's ZID mark. Imported (not from /public) so it is served with the build's static files. */
export function AssistantMark() {
  return <img src={icon.src} alt="" aria-hidden width={256} height={256} className="h-full w-full" />;
}
