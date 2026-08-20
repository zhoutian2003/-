import { createApp } from "./app";

export { createApp } from "./app";

const port = Number(process.env.PORT || 3001);

createApp()
  .then(({ app }) => {
    app.listen(port, () => {
      console.log(`Warehouse demo running at http://127.0.0.1:${port}`);
    });
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
