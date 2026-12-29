import "dotenv/config";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  ChatInputCommandInteraction,
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
} from "discord.js";

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const dataDir = process.env.DATA_DIR ?? "/app/data";
const dataFile = path.join(dataDir, "store.json");

if (!token || !clientId) {
  throw new Error("DISCORD_TOKEN and DISCORD_CLIENT_ID must be set.");
}

type Store = Record<string, string>;
let store: Store = {};
let writeQueue = Promise.resolve();

async function loadStore(): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  try {
    store = JSON.parse(await readFile(dataFile, "utf8")) as Store;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    store = {};
    await persistStore();
  }
}

function persistStore(): Promise<void> {
  const snapshot = JSON.stringify(store, null, 2);
  writeQueue = writeQueue.then(async () => {
    const temporaryFile = `${dataFile}.tmp`;
    await writeFile(temporaryFile, snapshot, "utf8");
    await rename(temporaryFile, dataFile);
  });
  return writeQueue;
}

const commands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check whether the bot is responding."),
  new SlashCommandBuilder()
    .setName("remember")
    .setDescription("Save a value that survives bot restarts.")
    .addStringOption((option) =>
      option.setName("key").setDescription("A short name for this value.").setRequired(true),
    )
    .addStringOption((option) =>
      option.setName("value").setDescription("The value to save.").setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName("recall")
    .setDescription("Read a saved value.")
    .addStringOption((option) =>
      option.setName("key").setDescription("The key to look up.").setRequired(true),
    ),
].map((command) => command.toJSON());

async function handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  if (interaction.commandName === "ping") {
    await interaction.reply("Pong!");
    return;
  }

  if (interaction.commandName === "remember") {
    const key = interaction.options.getString("key", true).trim();
    const value = interaction.options.getString("value", true);
    if (!key) {
      await interaction.reply({ content: "The key cannot be empty.", ephemeral: true });
      return;
    }
    store[key] = value;
    await persistStore();
    await interaction.reply(`Saved **${key}**.`);
    return;
  }

  if (interaction.commandName === "recall") {
    const key = interaction.options.getString("key", true).trim();
    const value = store[key];
    await interaction.reply(value === undefined ? `Nothing saved for **${key}**.` : value);
  }
}

async function main(): Promise<void> {
  await loadStore();

  const rest = new REST({ version: "10" }).setToken(token!);
  await rest.put(Routes.applicationCommands(clientId!), { body: commands });
  console.log("Registered global slash commands.");

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.once("ready", (readyClient) => {
    console.log(`Logged in as ${readyClient.user.tag}`);
  });
  client.on("interactionCreate", async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    try {
      await handleCommand(interaction);
    } catch (error) {
      console.error("Command failed:", error);
      const response = { content: "Something went wrong while handling that command.", ephemeral: true };
      if (interaction.replied || interaction.deferred) await interaction.followUp(response);
      else await interaction.reply(response);
    }
  });

  await client.login(token!);
}

main().catch((error: unknown) => {
  console.error("Bot startup failed:", error);
  process.exitCode = 1;
});
