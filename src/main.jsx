import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";

import { onAuthStateChanged, signInAnonymously } from "firebase/auth";
import { auth } from "./firebase.js";

function Boot() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (user) {
        setReady(true);
        return;
      }
      await signInAnonymously(auth);
    });
    return () => unsub();
  }, []);

  if (!ready) return null;
  return <App />;
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Boot />
  </StrictMode>
);