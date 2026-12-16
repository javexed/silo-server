import Downloaded from "./Downloaded";

/**
 * The app with no connection: only what is downloaded on this device, at
 * whatever address the app was on (it comes back there with the connection).
 * The player route sits outside this (App.tsx), so it plays the same either way.
 */
export default function OfflineApp() {
  return (
    <div className="bg-background min-h-dvh" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <Downloaded />
    </div>
  );
}
