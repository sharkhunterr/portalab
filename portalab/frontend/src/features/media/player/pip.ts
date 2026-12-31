import { type RefObject, useEffect, useRef, useState } from "react";

/**
 * Picture in picture. A browser that has the feature may still refuse it: Android turns it off for an app the
 * owner of the phone did not allow, and some phones accept, then close the small window at once. The member is
 * told what happened, and what to allow, instead of a button that does nothing.
 */
export type PipProblem = "android" | "wait" | "failed";

const CLOSED_AT_ONCE_MS = 1_200; // no one closes the window that fast: the system did
const NO_ANSWER_MS = 4_000;

export const onAndroid = () => /android/i.test(navigator.userAgent);

/** the button is there when the browser can, and on Android when a setting only has to be allowed */
export const pipOffered = () =>
  typeof document !== "undefined" &&
  "pictureInPictureEnabled" in document &&
  (document.pictureInPictureEnabled || onAndroid());

const refused = (): PipProblem => (onAndroid() ? "android" : "failed");

export function usePip(
  videoRef: RefObject<HTMLVideoElement | null>,
  onProblem: (problem: PipProblem) => void,
) {
  const [active, setActive] = useState(false);
  const latest = useRef(onProblem);
  latest.current = onProblem;
  const enteredAt = useRef(0);
  const leaving = useRef(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnter = () => {
      enteredAt.current = Date.now();
      leaving.current = false;
      setActive(true);
    };
    const onLeave = () => {
      setActive(false);
      if (!leaving.current && Date.now() - enteredAt.current < CLOSED_AT_ONCE_MS) latest.current(refused());
    };
    video.addEventListener("enterpictureinpicture", onEnter);
    video.addEventListener("leavepictureinpicture", onLeave);
    return () => {
      video.removeEventListener("enterpictureinpicture", onEnter);
      video.removeEventListener("leavepictureinpicture", onLeave);
    };
  }, [videoRef]);

  const toggle = () => {
    const video = videoRef.current;
    if (!video) return;
    if (document.pictureInPictureElement) {
      leaving.current = true;
      document.exitPictureInPicture().catch(() => undefined);
      return;
    }
    if (!document.pictureInPictureEnabled) return latest.current(refused());
    if (video.readyState === HTMLMediaElement.HAVE_NOTHING) return latest.current("wait");
    let answered = false;
    const answer = (problem?: PipProblem) => {
      window.clearTimeout(timer);
      if (!answered && problem) latest.current(problem);
      answered = true;
    };
    const timer = window.setTimeout(() => answer(refused()), NO_ANSWER_MS);
    // asked in the press itself: a browser refuses it later
    video.requestPictureInPicture().then(
      () => answer(),
      (error: unknown) =>
        answer(error instanceof DOMException && error.name === "NotSupportedError" ? refused() : "failed"),
    );
  };

  return { active, toggle };
}
