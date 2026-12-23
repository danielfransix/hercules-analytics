import { createRoot } from "react-dom/client";
import "@fontsource-variable/elms-sans/wght.css";
import "./styles.css";

function App() {
  return (
    <main className="grid min-h-dvh place-items-center px-6 py-12">
      <div className="w-full max-w-2xl rounded-3xl border border-divider bg-panel p-8 sm:p-12">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Hercules Analytics</h1>
        <p className="mt-3 text-base text-muted">Local analytics workspace</p>
      </div>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing Hercules Analytics root element");

createRoot(root).render(<App />);
