//! New-project templates for Discord bots: Python (discord.py), JavaScript (discord.js) and Java (JDA).
//! Each bot has the same three slash commands (/ping, /hello, /roll), reads its token from .env and
//! comes with a README that walks through creating the bot on Discord's developer portal.

use std::path::Path;

const DISCORD_PY: &str = "2.7.1";
const PY_DOTENV: &str = "1.2.4";
const DISCORD_JS: &str = "14.28.1";
const JS_DOTENV: &str = "18.0.10";
const JDA: &str = "6.7.0";
const JAVA_DOTENV: &str = "3.2.0";
const SLF4J: &str = "2.0.20";

/// Write the files for `kind` ("discord-py", "discord-js" or "discord-java"). Returns false for other kinds.
pub fn write_template(
    root: &Path,
    kind: &str,
    name: &str,
    pkg: &str,
    write: impl Fn(&Path, &str, &str) -> Result<(), String>,
) -> Result<bool, String> {
    let fill = |s: &str| s.replace("{name}", name).replace("{slug}", &slug(name)).replace("{pkg}", pkg);
    let run_hint = match kind {
        "discord-py" => "Open `bot.py` and press **Run**. The first run makes a `.venv` folder and installs the packages from `requirements.txt`.",
        "discord-js" => "Open `index.js` and press **Run**. The first run installs the packages (`npm install`).",
        "discord-java" => "Open `Main.java` and press **Run** (Gradle downloads JDA the first time).",
        _ => return Ok(false),
    };
    write(root, ".env", ENV)?;
    write(root, ".env.example", ENV)?;
    write(root, "README.md", &fill(&README.replace("{run}", run_hint)))?;
    match kind {
        "discord-py" => {
            write(root, "bot.py", &fill(PY_BOT))?;
            write(root, "requirements.txt", &format!("discord.py>={DISCORD_PY}\npython-dotenv>={PY_DOTENV}\n"))?;
            write(root, ".gitignore", ".env\n.venv/\n__pycache__/\n")?;
        }
        "discord-js" => {
            write(root, "index.js", &fill(JS_BOT))?;
            write(
                root,
                "package.json",
                &fill(&JS_PACKAGE.replace("{discordjs}", DISCORD_JS).replace("{dotenv}", JS_DOTENV)),
            )?;
            write(root, ".gitignore", ".env\nnode_modules/\n")?;
        }
        "discord-java" => {
            let pkg_path = pkg.replace('.', "/");
            write(root, "settings.gradle", &fill("rootProject.name = '{slug}'\n"))?;
            write(root, "build.gradle", &fill(&JAVA_GRADLE.replace("{jda}", JDA).replace("{dotenv}", JAVA_DOTENV).replace("{slf4j}", SLF4J)))?;
            write(root, &format!("src/main/java/{pkg_path}/Main.java"), &fill(JAVA_BOT))?;
            write(root, ".gitignore", ".env\n.gradle/\nbuild/\nout/\n")?;
        }
        _ => unreachable!(),
    }
    Ok(true)
}

fn slug(name: &str) -> String {
    let s: String = name.trim().to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let s = s.trim_matches('-').to_string();
    if s.is_empty() { "discord-bot".into() } else { s }
}

const ENV: &str = "# Your bot's token from https://discord.com/developers/applications (Bot -> Reset Token).
# Keep it secret: anyone with it can control your bot. This file is not committed to git.
DISCORD_TOKEN=

# Optional: the ID of your test server. Slash commands then show up there right away.
# (Discord: Settings -> Advanced -> Developer Mode, then right-click the server -> Copy Server ID)
GUILD_ID=
";

const README: &str = "# {name}

A Discord bot with three slash commands: `/ping`, `/hello` and `/roll`.

## 1. Create the bot on Discord

1. Go to https://discord.com/developers/applications and click **New Application**.
2. Open **Bot**, click **Reset Token** and copy the token.
3. Paste it into the `.env` file in this project, after `DISCORD_TOKEN=`.
   Never share the token or put it in your code.

## 2. Add the bot to your server

1. In the developer portal open **OAuth2 -> URL Generator**.
2. Tick the scopes **bot** and **applications.commands**, and the bot permission **Send Messages**.
3. Open the URL at the bottom and choose your server.

Tip: put your server's ID in `.env` after `GUILD_ID=` so new commands appear there right away.

## 3. Run it

{run}

When the Output shows `Logged in as ...`, type `/ping` in your server.

## Add your own command

Copy one of the commands in the code, give it a new name and description, and run the bot again.
";

const PY_BOT: &str = r#"import os
import random

import discord
from discord import app_commands
from dotenv import load_dotenv

load_dotenv()
TOKEN = os.getenv("DISCORD_TOKEN", "").strip()
GUILD_ID = os.getenv("GUILD_ID", "").strip()


class Bot(discord.Client):
    def __init__(self) -> None:
        super().__init__(intents=discord.Intents.default())
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self) -> None:
        # Send the slash commands to Discord. With GUILD_ID they show up in that server right away.
        if GUILD_ID:
            guild = discord.Object(id=int(GUILD_ID))
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)
        else:
            await self.tree.sync()


bot = Bot()


@bot.event
async def on_ready() -> None:
    print(f"Logged in as {bot.user}. Try /ping in your server.")


@bot.tree.command(description="Check that the bot is alive")
async def ping(interaction: discord.Interaction) -> None:
    await interaction.response.send_message(f"Pong! {round(bot.latency * 1000)} ms")


@bot.tree.command(description="Say hello")
async def hello(interaction: discord.Interaction) -> None:
    await interaction.response.send_message(f"Hello, {interaction.user.mention}!")


@bot.tree.command(description="Roll a dice")
@app_commands.describe(sides="How many sides the dice has (default 6)")
async def roll(interaction: discord.Interaction, sides: app_commands.Range[int, 2, 1000] = 6) -> None:
    await interaction.response.send_message(f"🎲 You rolled **{random.randint(1, sides)}** (1-{sides})")


if __name__ == "__main__":
    if not TOKEN:
        raise SystemExit("No bot token yet. Open .env and paste your token after DISCORD_TOKEN= (see README.md).")
    bot.run(TOKEN)
"#;

const JS_PACKAGE: &str = r#"{
  "name": "{slug}",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "main": "index.js",
  "scripts": {
    "start": "node index.js"
  },
  "dependencies": {
    "discord.js": "^{discordjs}",
    "dotenv": "^{dotenv}"
  }
}
"#;

const JS_BOT: &str = r#"import dotenv from "dotenv";
import { Client, Events, GatewayIntentBits, MessageFlags, REST, Routes, SlashCommandBuilder } from "discord.js";

dotenv.config({ quiet: true });
const token = process.env.DISCORD_TOKEN?.trim();
const guildId = process.env.GUILD_ID?.trim();

if (!token) {
  console.error("No bot token yet. Open .env and paste your token after DISCORD_TOKEN= (see README.md).");
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

// Each command: what Discord shows (data) and what the bot does (run).
const commands = [
  {
    data: new SlashCommandBuilder().setName("ping").setDescription("Check that the bot is alive"),
    run: (interaction) => interaction.reply(`Pong! ${client.ws.ping} ms`),
  },
  {
    data: new SlashCommandBuilder().setName("hello").setDescription("Say hello"),
    run: (interaction) => interaction.reply(`Hello, ${interaction.user}!`),
  },
  {
    data: new SlashCommandBuilder()
      .setName("roll")
      .setDescription("Roll a dice")
      .addIntegerOption((o) => o.setName("sides").setDescription("How many sides the dice has (default 6)").setMinValue(2).setMaxValue(1000)),
    run: (interaction) => {
      const sides = interaction.options.getInteger("sides") ?? 6;
      return interaction.reply(`🎲 You rolled **${1 + Math.floor(Math.random() * sides)}** (1-${sides})`);
    },
  },
];

client.once(Events.ClientReady, async (c) => {
  // Send the slash commands to Discord. With GUILD_ID they show up in that server right away.
  const rest = new REST().setToken(token);
  const route = guildId ? Routes.applicationGuildCommands(c.user.id, guildId) : Routes.applicationCommands(c.user.id);
  await rest.put(route, { body: commands.map((cmd) => cmd.data.toJSON()) });
  console.log(`Logged in as ${c.user.tag}. Try /ping in your server.`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const command = commands.find((cmd) => cmd.data.name === interaction.commandName);
  try {
    await command?.run(interaction);
  } catch (err) {
    console.error(err);
    const reply = { content: "Something went wrong running that command.", flags: MessageFlags.Ephemeral };
    if (interaction.replied || interaction.deferred) await interaction.followUp(reply);
    else await interaction.reply(reply);
  }
});

client.login(token);
"#;

const JAVA_GRADLE: &str = r#"plugins {
    id 'application'
}

group = '{pkg}'
version = '1.0-SNAPSHOT'

repositories {
    mavenCentral()
}

dependencies {
    implementation('net.dv8tion:JDA:{jda}') {
        exclude module: 'opus-java' // voice support, not needed for slash commands
    }
    implementation 'io.github.cdimascio:dotenv-java:{dotenv}'
    runtimeOnly 'org.slf4j:slf4j-simple:{slf4j}' // shows JDA's log messages
}

java {
    toolchain {
        languageVersion = JavaLanguageVersion.of(21)
    }
}

application {
    mainClass = '{pkg}.Main'
}

tasks.withType(JavaCompile).configureEach {
    options.encoding = 'UTF-8'
}
"#;

const JAVA_BOT: &str = r#"package {pkg};

import io.github.cdimascio.dotenv.Dotenv;
import java.util.List;
import java.util.concurrent.ThreadLocalRandom;
import net.dv8tion.jda.api.JDA;
import net.dv8tion.jda.api.JDABuilder;
import net.dv8tion.jda.api.entities.Guild;
import net.dv8tion.jda.api.events.interaction.command.SlashCommandInteractionEvent;
import net.dv8tion.jda.api.hooks.ListenerAdapter;
import net.dv8tion.jda.api.interactions.commands.OptionMapping;
import net.dv8tion.jda.api.interactions.commands.OptionType;
import net.dv8tion.jda.api.interactions.commands.build.Commands;
import net.dv8tion.jda.api.interactions.commands.build.SlashCommandData;

public class Main extends ListenerAdapter {
    public static void main(String[] args) throws InterruptedException {
        Dotenv env = Dotenv.configure().ignoreIfMissing().load();
        String token = env.get("DISCORD_TOKEN", "").trim();
        String guildId = env.get("GUILD_ID", "").trim();
        if (token.isEmpty()) {
            System.err.println("No bot token yet. Open .env and paste your token after DISCORD_TOKEN= (see README.md).");
            System.exit(1);
        }

        JDA jda = JDABuilder.createLight(token).addEventListeners(new Main()).build();
        jda.awaitReady();

        // Each slash command Discord shows. What they do is in onSlashCommandInteraction below.
        List<SlashCommandData> commands = List.of(
                Commands.slash("ping", "Check that the bot is alive"),
                Commands.slash("hello", "Say hello"),
                Commands.slash("roll", "Roll a dice")
                        .addOption(OptionType.INTEGER, "sides", "How many sides the dice has (default 6)", false));

        // With GUILD_ID the commands show up in that server right away.
        Guild guild = guildId.isEmpty() ? null : jda.getGuildById(guildId);
        if (guild != null) guild.updateCommands().addCommands(commands).queue();
        else jda.updateCommands().addCommands(commands).queue();

        System.out.println("Logged in as " + jda.getSelfUser().getName() + ". Try /ping in your server.");
    }

    @Override
    public void onSlashCommandInteraction(SlashCommandInteractionEvent event) {
        switch (event.getName()) {
            case "ping" -> event.reply("Pong! " + event.getJDA().getGatewayPing() + " ms").queue();
            case "hello" -> event.reply("Hello, " + event.getUser().getAsMention() + "!").queue();
            case "roll" -> {
                int sides = Math.max(2, event.getOption("sides", 6, OptionMapping::getAsInt));
                int rolled = ThreadLocalRandom.current().nextInt(1, sides + 1);
                event.reply("🎲 You rolled **" + rolled + "** (1-" + sides + ")").queue();
            }
            default -> event.reply("I don't know that command.").setEphemeral(true).queue();
        }
    }
}
"#;

#[cfg(test)]
mod tests {
    use super::write_template;

    #[test]
    fn writes_all_three() {
        let out = std::env::var("DISCORD_TPL_OUT").map(std::path::PathBuf::from).unwrap_or_else(|_| std::env::temp_dir().join("puirkle-discord-test"));
        for kind in ["discord-py", "discord-js", "discord-java"] {
            let root = out.join(kind);
            let _ = std::fs::remove_dir_all(&root);
            let w = |r: &std::path::Path, rel: &str, c: &str| {
                let p = r.join(rel);
                std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
                std::fs::write(p, c).map_err(|e| e.to_string())
            };
            assert!(write_template(&root, kind, "My Bot", "com.example.bot", w).unwrap());
            let readme = std::fs::read_to_string(root.join("README.md")).unwrap();
            assert!(readme.starts_with("# My Bot") && !readme.contains("{run}"));
            assert!(root.join(".env").exists() && root.join(".gitignore").exists());
        }
        assert!(out.join("discord-java/src/main/java/com/example/bot/Main.java").exists());
        let pkg = std::fs::read_to_string(out.join("discord-js/package.json")).unwrap();
        assert!(pkg.contains("\"name\": \"my-bot\"") && pkg.contains("discord.js"));
        assert!(!write_template(&out, "python", "x", "p", |_, _, _| Ok(())).unwrap());
    }
}
