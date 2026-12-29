/**
 * One-off maintenance script:
 * - Deletes ALL rows from the Note table.
 * - Inserts one Note pointing at the R2 object: notes/free/Cardio Assessment.pdf
 *
 * Run from repo root or server/ with env loaded, e.g.:
 *   cd server && npx tsx scripts/replace-notes-with-cardio.ts
 *
 * Before running, ensure your server R2 env (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
 * R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME if not the default) matches the
 * bucket that contains the uploaded PDF.
 */
import "dotenv/config"
import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "../generated/prisma/client.js"

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL ?? "" }),
})

async function main() {
  const deleted = await prisma.note.deleteMany({})
  console.log(`Deleted ${deleted.count} note(s).`)

  const created = await prisma.note.create({
    data: {
      title: "Cardio Assessment",
      description: null,
      tag: null,
      category: "notes",
      // Preview image shown on the site card. Replace with a real URL/path if desired.
      // Examples: "/images/cardio-assessment.png" (same-origin) or an allowed absolute URL.
      image: null,
      imageDark: null,
      fileKey: "notes/free/Cardio Assessment.pdf",
      fileName: "Cardio Assessment.pdf",
      fileSize: null,
      status: "UPLOADED",
      isPublished: true,
      uploadedAt: new Date(),
    },
  })

  console.log(`Created note id=${created.id} title="${created.title}" fileKey="${created.fileKey}"`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
