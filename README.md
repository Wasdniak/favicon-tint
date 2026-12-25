# Favicon Tint

> **Personal project.** Built for my own setup (Zen + Sine, often with Zia's see-through compact sidebar). Shared as-is: no support, and it may break when Zen updates. Issues and PRs may not get a response.

A Sine mod that lightly tints Zen's sidebar with the colour of the current tab's favicon, and fades between colours as you switch tabs.

## Install

This is a JavaScript mod and needs the [Sine](https://github.com/CosmoCreeper/Sine) mod manager.

1. In Zen, open **Settings → Sine Mods**, click the gear (**Open settings**) and turn on **Enable installing JS from unofficial sources**.
2. Under the Marketplace, in the **add your own locally from a GitHub repo** box, enter `Wasdniak/favicon-tint` and click **Install**.
3. Go to `about:support`, click **Clear startup cache**, and restart Zen.

Sine checks this repo for updates on its own (unless auto-updates are off for Sine or for this mod).

## What it does

- Picks the strongest colour in the favicon, ignoring greys, black and white. Mostly grey or black-and-white icons (GitHub, X, Wikipedia) give no tint, so the sidebar goes back to your theme.
- Evens out the colour in [EvenLch](https://meetevenlab.vercel.app/), so a dark navy icon and a neon yellow one give a similar gentle wash with uniform perceived brightness and contrast.
- **Two-tone gradient** (the default): blends from the icon's main colour to its second colour, like Zen's two-colour themes. Single-colour icons get a neighbouring shade. It blends along EvenLab's vivid EvenLch hue arc (5 deltaE-spaced stops), so midpoints stay colourful, in-gamut, and smooth near black without LCH's blue-to-purple shift. Prefer one flat colour? Set Tint style to Solid.
- Works with the sidebar on either side. In compact mode the floating sidebar gets the tint, which looks especially good with Zia's see-through sidebar.
- Sits as an extra layer on top of your workspace theme without changing it.

## Settings

In **Settings → Sine Mods → Favicon Tint**:

| Setting | Options |
|---|---|
| Tint the sidebar | On / off |
| Tint strength | Faint, Light (default), Medium, Strong |
| Tint style | Two-tone gradient (default), Solid colour |
| Tint area | Sidebar, fading into the frame (default); Whole window frame |

Changes apply straight away. For a strength between the presets, set `sine.favicon-tint.strength` in `about:config` to any number from 0 to 60.

## Turning it off

Disable the mod in **Settings → Sine Mods**. The tint is removed straight away, with no restart needed.

## Releasing an update

Sine only installs an update when `updatedAt` in `theme.json` is newer than the installed copy's. For every release, bump `version`, set `updatedAt` to the current UTC time, then commit and push to `main`.

## License

MIT, see [LICENSE](LICENSE).
