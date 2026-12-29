import "dotenv/config";
import { Client, GatewayIntentBits, REST, Routes } from "discord.js";

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;

if (!token || !clientId) {
  throw new Error("DISCORD_TOKEN and DISCORD_CLIENT_ID must be set.");
}

async function main(): Promise<void> {
  const rest = new REST({ version: "10" }).setToken(token!);
  await rest.put(Routes.applicationCommands(clientId!), { body: [] });
  console.log("Cleared all global slash commands for this application.");

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.once("ready", (readyClient) => {
    console.log(`Logged in as ${readyClient.user.tag}; no slash commands are registered.`);
  });

  await client.login(token!);
}

main().catch((error: unknown) => {
  console.error("Bot startup failed:", error);
  process.exitCode = 1;
});
