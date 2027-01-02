import { useState, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { stopDevice } from "./device";
import { Hero } from "./Hero";
import { AccountHeader } from "./Settings";
import { Identity } from "./Identity";
import { watchRemoval, type Profile } from "./storage";
import { Chat } from "./Chat";
import { clearAccess } from "./relay";
import "./style.css";

const root = createRoot(document.getElementById("root")!);
function idleLimit() {
  const seconds = Number(localStorage.sessionLock);
  return [30, 60, 300].includes(seconds) ? seconds * 1000 : 0;
}
let locked = false;

function discard() {
  if (locked) return;
  locked = true;
  document.documentElement.classList.add("locking");
  clearAccess();
  stopDevice();
  root.unmount();
}

function lock() {
  discard();
  // Disposal must work even if storage is unavailable or the reload fails.
  location.reload();
}

window.addEventListener("pagehide", discard);
window.addEventListener("pageshow", (event) => {
  if (event.persisted || locked) lock();
});

function App() {
  const [profile, setProfile] = useState<Profile>();
  const [dark, setDark] = useState(() =>
    localStorage.theme
      ? localStorage.theme === "dark"
      : matchMedia("(prefers-color-scheme:dark)").matches,
  );
  const [green, setGreen] = useState(() => localStorage.palette === "green");
  const theme = { dark, setDark, green, setGreen, lock };
  useEffect(() => watchRemoval(lock), []);
  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    function stopMotion() {
      if (motion.matches)
        document.getAnimations().forEach((animation) => animation.cancel());
    }
    motion.addEventListener("change", stopMotion);
    return () => motion.removeEventListener("change", stopMotion);
  }, []);
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.theme = dark ? "dark" : "light";
    dataset.palette = green ? "green" : "blue";
    localStorage.theme = dataset.theme;
    localStorage.palette = dataset.palette;
  }, [dark, green]);
  // Include password entry and pending key downloads. Recheck elapsed time
  // before input can extend a timer suspended during sleep or tab freezing.
  useEffect(() => {
    let deadline = Infinity;
    let monotonic = Infinity;
    let timer: number | undefined;
    function check() {
      if (Date.now() >= deadline || performance.now() >= monotonic) {
        lock();
        return false;
      }
      return true;
    }
    function schedule(ms: number) {
      clearTimeout(timer);
      if (!ms) {
        deadline = monotonic = Infinity;
        return;
      }
      deadline = Date.now() + ms;
      monotonic = performance.now() + ms;
      timer = window.setTimeout(lock, ms);
    }
    function activity(event: Event) {
      if (!check()) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else if (event.isTrusted && !document.hidden)
        schedule(profile ? idleLimit() : 300000);
    }
    function visibility() {
      if (!check()) return;
      if (document.hidden && Number.isFinite(deadline)) {
        schedule(
          Math.min(
            localStorage.quickLock === "on" ? 10000 : 60000,
            deadline - Date.now(),
            monotonic - performance.now(),
          ),
        );
      }
      document.documentElement.classList.toggle("concealed", document.hidden);
    }
    const events = ["pointerdown", "keydown", "wheel", "input", "change"];
    events.forEach((name) => window.addEventListener(name, activity, true));
    document.addEventListener("visibilitychange", visibility);
    const adjust = () => {
      if (check() && !document.hidden) schedule(profile ? idleLimit() : 300000);
    };
    window.addEventListener("crypchat-lock-change", adjust);
    window.addEventListener("focus", check);
    adjust();
    visibility();
    return () => {
      clearTimeout(timer);
      events.forEach((name) =>
        window.removeEventListener(name, activity, true),
      );
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("crypchat-lock-change", adjust);
      window.removeEventListener("focus", check);
    };
  }, [!!profile]);
  return (
    <>
      {!profile && <Hero />}
      <div className={profile ? "surface signedIn" : "surface"}>
        {!profile && <AccountHeader theme={theme} />}
        {profile ? (
          <Chat
            theme={theme}
            key={profile.fingerprint}
            me={profile}
            onNew={setProfile}
          />
        ) : (
          <Identity onCreate={setProfile} />
        )}
      </div>
    </>
  );
}
root.render(<App />);
