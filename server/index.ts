import "dotenv/config";
import { Store } from "./store.js";
import { createApp } from "./app.js";
import { createAnalyzer } from "./ai.js";

const store = new Store(process.env.DB_PATH || "data/notebook.sqlite");
const port = Number(process.env.PORT || 3003);
const server = createApp(store, createAnalyzer()).listen(
  port,
  "127.0.0.1",
  () => {
    console.log(`Notebook: http://127.0.0.1:${port}`);
    console.log(
      `AI: ${process.env.DEEPSEEK_API_KEY ? "configured (not proof of connectivity)" : "offline, explicitly labelled"}`,
    );
  },
);
server.on("error", (error) => {
  console.error(error.message);
  store.close();
  process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () =>
    server.close(() => {
      store.close();
      process.exit(0);
    }),
  );
