import { createRoot } from "react-dom/client";
import { App } from "./app";
import { installApiMock } from "./api-mock";
import "./styles.css";

installApiMock();
createRoot(document.getElementById("root")!).render(<App />);
