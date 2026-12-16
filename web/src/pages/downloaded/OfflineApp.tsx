import { Navigate, Route, Routes } from "react-router";
import Downloaded from "./Downloaded";

/**
 * The app with no connection: only what is downloaded on this device. The
 * player route sits outside this (App.tsx), so it plays the same either way.
 */
export default function OfflineApp() {
  return (
    <div className="bg-background min-h-dvh" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <Routes>
        <Route path="/downloaded" element={<Downloaded />} />
        <Route path="*" element={<Navigate to="/downloaded" replace />} />
      </Routes>
    </div>
  );
}
