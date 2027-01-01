import "dotenv/config"
import { createApp } from "./app.js"
import service from "./service.mjs"

const port = service.port()
const app = createApp()

app.listen(port, "0.0.0.0", () => {
  console.log(`Server listening on http://localhost:${port}`)
})
