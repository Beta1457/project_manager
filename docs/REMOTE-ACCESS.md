# Using the Project Manager away from home

The Project Manager speaks plain HTTP and is built for your own network. To use it from a laptop or phone while you're out, connect those devices to the server through a **VPN that ends on the server itself**. Set up as below, the devices can reach the Project Manager and nothing else: not your other computers, and not other services on the server.

Two ways to do it:

- **[Option A: WireGuard on the server](#option-a-wireguard-on-the-server).** Fully self-hosted. You forward one UDP port on your router.
- **[Option B: Tailscale](#option-b-tailscale).** No router changes, it works even when your internet provider doesn't give you a public address, and the app gets an HTTPS address. Needs a free Tailscale account.

## Don't forward the app's port

Forwarding the Project Manager's port on your router, even an unusual one, would:

- put its login page in front of the whole internet. Bots scan every port, not just the common ones.
- send your password, session cookie and API tokens unencrypted across every network in between, hotel Wi-Fi included.
- make any future bug in the app reachable from anywhere.

A WireGuard port is different: WireGuard ignores every packet that isn't signed with one of your devices' keys, so to everyone else it looks closed.

Also leave your router's built-in **VPN server** feature off, if it has one. Those usually put connected devices on your whole home network, which is what this guide avoids.

**Both options encrypt everything** between your device and the server, and the tunnel ends on the server itself, so even plain HTTP never crosses a network unprotected. Option B also gives the app an HTTPS address with a real certificate: browsers stop marking it "Not secure", and the session cookie is only ever sent over HTTPS.

## Which option?

| | WireGuard on the server | Tailscale |
|---|---|---|
| Router changes | Forward one UDP port | None |
| Works when your provider uses CGNAT (no public IPv4 address) | No | Yes |
| Accounts and third parties | None | A Tailscale account; their servers only coordinate, your traffic is end-to-end encrypted |
| Same address at home and away | Only if your router supports NAT loopback | Yes |
| Address | `http://10.47.0.1:8080` | `https://pm.tail1234.ts.net`, with a real certificate |

For Option A, the server must accept connections from other devices. That's the "Let phones and other computers on your network connect?" question in `npm run setup` (`PM_HOST=0.0.0.0` in `.env`). Option B works either way.

## Option A: WireGuard on the server

The server listens on one UDP port. Your laptop and phone connect to it, and reach the Project Manager at the server's tunnel address, `http://10.47.0.1:8080`. The examples use:

| | Example | Yours |
|---|---|---|
| Tunnel addresses | server `10.47.0.1`, laptop `10.47.0.2`, phone `10.47.0.3` (subnet `10.47.0.0/24`) | Any private range your other networks don't use |
| WireGuard port | `51820` (UDP) | Any free UDP port. A different number doesn't add security, since WireGuard stays silent either way. |
| Project Manager port | `8080` | The port you chose in setup |
| Server's home network address | `192.168.1.10` | Shown by `ipconfig` on the server |
| Home address name | `yourname.mynetgear.com` | From step 3 |

The server steps below are for Windows, where the Project Manager's firewall script helps. On a Mac or Linux server the WireGuard configuration is the same, and the firewall rules are yours to write.

### 1. Check that your internet connection can accept connections

Your router's status page shows its **Internet (WAN) IP address**. Compare it with what [ifconfig.me](https://ifconfig.me) shows from any device at home.

- **The same:** good, carry on.
- **The router's WAN address starts with 100.64 to 100.127:** your provider shares one public address between many customers (CGNAT), so nothing can connect in. Use [Option B](#option-b-tailscale), or ask your provider for a public IPv4 address.
- **The router's WAN address is private (10.x, 172.16 to 172.31, or 192.168.x) and ifconfig.me shows something else:** there's a second router in front of yours, often the provider's modem. Put the modem in bridge mode, or forward the port on both.

### 2. Give the server a fixed address on your network

In your router, reserve an address for the server so it doesn't change and break the port forward. Look for **Address Reservation** or **DHCP reservation**; on NETGEAR routers it's under Advanced → Setup → LAN Setup. Menu names vary between routers and firmware versions.

### 3. Get a name for your home address (Dynamic DNS)

Your home's public address can change, so give it a name that follows it. Most routers can keep one updated for you.

- On NETGEAR routers: Advanced → Advanced Setup → Dynamic DNS, with NETGEAR as the provider, gives a free `yourname.mynetgear.com` name (run by No-IP). Free No-IP names must be confirmed by email every 30 days or they're deleted.
- Other providers: DuckDNS, No-IP, Cloudflare, or whatever your router supports.

### 4. Create the server's tunnel

1. Install WireGuard for Windows from [wireguard.com/install](https://www.wireguard.com/install/).
2. Open it and choose **Add Tunnel ▾ → Add empty tunnel…**. Name it `pm`. The app generates the server's key pair: the `PrivateKey` line in the editor stays on the server, and the **public key** shown above it is what the devices need. Public keys aren't secret.
3. Below the generated `PrivateKey` line, add the port and the server's tunnel address, then save:

   ```ini
   [Interface]
   PrivateKey = (generated by the app, keep it)
   ListenPort = 51820
   Address = 10.47.0.1/24
   ```

You'll add the laptop and phone in step 6.

### 5. Create a tunnel on the laptop and the phone

Each device makes its own key pair. Private keys never leave the device they were made on. Public keys aren't secret, so emailing or messaging them to yourself is fine.

**Laptop (Windows or macOS):** install WireGuard from [wireguard.com/install](https://www.wireguard.com/install/) (the Mac App Store on macOS). Choose **Add empty tunnel…**, note the laptop's **public key** shown at the top, and complete the configuration:

```ini
[Interface]
PrivateKey = (generated on the laptop, keep it)
Address = 10.47.0.2/32

[Peer]
PublicKey = (the server's public key from step 4)
Endpoint = yourname.mynetgear.com:51820
AllowedIPs = 10.47.0.1/32
```

`AllowedIPs = 10.47.0.1/32` sends only traffic for the server through the tunnel. Everything else, like browsing and email, uses your normal connection.

**Laptop (Linux):** install `wireguard-tools`, make keys with `wg genkey | tee laptop.key | wg pubkey > laptop.pub`, put the configuration above in `/etc/wireguard/pm.conf` (with the contents of `laptop.key` as the `PrivateKey`), and connect with `sudo wg-quick up pm`.

**Phone:** install the WireGuard app (App Store or Google Play). Tap **+ → Create from scratch**, name it, and tap **Generate keypair**; note the phone's **public key**. Set **Addresses** to `10.47.0.3/32`. Add a peer with the server's public key, **Endpoint** `yourname.mynetgear.com:51820` and **Allowed IPs** `10.47.0.1/32`, then save.

### 6. Add the devices to the server's tunnel

Back on the server, edit the `pm` tunnel and add one `[Peer]` block per device, below the `[Interface]` lines:

```ini
[Peer]
# laptop
PublicKey = (the laptop's public key)
AllowedIPs = 10.47.0.2/32

[Peer]
# phone
PublicKey = (the phone's public key)
AllowedIPs = 10.47.0.3/32
```

Save, then click **Activate**. An activated tunnel runs as a Windows service and comes back after a reboot.

Many WireGuard server guides also turn on IP routing or NAT (`New-NetNat`, `IPEnableRouter`). **Skip that:** it's what would put your devices on your whole home network. Without it they can only reach the server.

### 7. Set up the server's firewall

In an **Administrator** PowerShell, in the Project Manager folder:

```powershell
New-NetFirewallRule -DisplayName "WireGuard (UDP 51820)" -Direction Inbound -Action Allow -Protocol UDP -LocalPort 51820 -Profile Any
```

```powershell
.\scripts\open-firewall.ps1 -VpnSubnet 10.47.0.0/24
```

- The first rule lets WireGuard's packets in. WireGuard only answers devices whose keys you added.
- The script lets devices on the tunnel reach the Project Manager. It also blocks **every other port** for them, so Remote Desktop, file sharing, game servers or anything else on the server stays out of reach through the tunnel, whatever other firewall rules allow.

Check the result with `Get-NetFirewallRule -DisplayName "Project Manager*" | Format-Table DisplayName, Action, Enabled`. If you change the Project Manager's port later, run the script again with the same `-VpnSubnet`.

### 8. Forward the WireGuard port on your router

Forward **UDP** port `51820` to the server's address (`192.168.1.10`). On NETGEAR routers: Advanced → Advanced Setup → Port Forwarding / Port Triggering → **Add Custom Service**. Choose **UDP**, enter `51820` as both the external and internal port, and the server's address as the internal IP.

Forward only this one UDP port. Nothing for the Project Manager's port.

### 9. Test it

1. On the phone, **turn Wi-Fi off** so it uses mobile data, and switch the tunnel on.
2. Open `http://10.47.0.1:8080`.
3. The WireGuard apps show a **latest handshake** time once the phone and the server have connected.

From your home Wi-Fi the tunnel only connects if your router supports **NAT loopback** (most do). If it does, you can leave the tunnel on all the time and use one address everywhere. If it doesn't, switch the tunnel off at home and use the server's home address there.

On iPhone, **Edit → On-Demand Activation** can switch the tunnel on by itself, for example on mobile data and on Wi-Fi other than yours.

**No handshake?** Check, in order:

- CGNAT (step 1).
- The port forward: it must be **UDP**, to the right address.
- That your home address name points at your current address (compare `nslookup yourname.mynetgear.com` with ifconfig.me).
- The `WireGuard (UDP 51820)` firewall rule on the server.
- The keys: each side needs the *other* side's public key.

**Handshake, but the page doesn't load?** Check that `open-firewall.ps1` ran with `-VpnSubnet`, and that the server accepts connections from other devices (`PM_HOST=0.0.0.0` in `.env`).

### Your coding agent on the laptop

Point the laptop's integration (Claude Code or another agent) at the tunnel address. With the tunnel connected, re-run the installer in your code project, downloading it through the tunnel so it defaults to that address. It keeps your token and project.

macOS / Linux:

```bash
curl -fsSL http://10.47.0.1:8080/integration/install.mjs -o /tmp/pm-install.mjs && node /tmp/pm-install.mjs
```

Windows (PowerShell):

```powershell
irm http://10.47.0.1:8080/integration/install.mjs -OutFile $env:TEMP\pm-install.mjs; node $env:TEMP\pm-install.mjs
```

This works at home too as long as the tunnel connects there (NAT loopback, above). If your router doesn't support that, Tailscale avoids the problem.

### Lost a device?

On the server, delete its `[Peer]` block from the tunnel and save. Also revoke its API token in **Settings** (under its project's **API tokens**) if it had one.

## Option B: Tailscale

[Tailscale](https://tailscale.com) builds the same kind of WireGuard tunnel for you, and gets through routers and CGNAT without any port forwarding. Its **Serve** feature also gives the Project Manager an HTTPS address with a real certificate, like `https://pm.tail1234.ts.net`, the same at home and away. The free Personal plan is enough.

The commands below are for the server. On Windows, run them in PowerShell as the Windows account that signed in to Tailscale; if PowerShell doesn't find `tailscale`, use `& "C:\Program Files\Tailscale\tailscale.exe"` instead.

1. **Install Tailscale** on the server, the laptop and the phone ([tailscale.com/download](https://tailscale.com/download)), and sign in with the same account on each.
2. **Keep the server connected.** On a Windows server, turn on unattended mode so Tailscale stays connected when nobody is signed in to Windows: right-click Tailscale's tray icon → **Preferences** → **Run unattended**, or run `tailscale set --unattended=true`. In the Tailscale admin console, open the server's **⋯** menu on the **Machines** page and choose **Disable key expiry**, so it doesn't drop off the network after 180 days.
3. **Give the server a name you don't mind being public.** The name becomes part of the address, and every HTTPS certificate is recorded in public Certificate Transparency logs, name included. On the Machines page, open the server's **⋯** menu → **Edit machine name…** and pick something like `pm`. The rest of the address, like `tail1234.ts.net`, is your Tailscale network's name, shown on the admin console's **DNS** page.
4. **Turn on HTTPS certificates:** on the admin console's **DNS** page, check that **MagicDNS** is on, then under **HTTPS Certificates** choose **Enable HTTPS**.
5. **Serve the Project Manager** over HTTPS, with your Project Manager port:

   ```powershell
   tailscale serve --bg 8080
   ```

   It prints the address, `https://pm.tail1234.ts.net/`, and keeps serving in the background, also after restarts. The first visit can take a little longer while Tailscale gets the certificate. `tailscale serve status` shows what's served, and `tailscale serve reset` stops it.

   - Use `serve`, never `funnel`: Funnel would put the app on the public internet.
   - No firewall rule is needed: Tailscale hands each connection to the app on the server itself (`127.0.0.1`). The Project Manager believes the forwarded headers of a proxy on the same computer, and only that, so it still knows which device connected and that it used HTTPS. Another reverse proxy on the same computer, like Caddy, works the same way.
6. **Limit your devices to the Project Manager.** By default, every device on your Tailscale network can reach every port on every other device. Find the server's two Tailscale addresses (one IPv4, one IPv6) with `tailscale ip`. Then in the admin console open **Access controls** and replace the default rules with a single grant, with those addresses in place of the examples:

   ```json
   {
     "grants": [
       { "src": ["autogroup:member"], "dst": ["100.101.102.103", "fd7a:115c:a1e0::1234:5678"], "ip": ["tcp:443"] }
     ]
   }
   ```

   Port 443 is the HTTPS address from step 5. Devices normally connect over IPv4. Listing the IPv6 address too keeps the address working on a device that tries IPv6 first, because a rule for one address doesn't cover the other. If you use Tailscale for other things too, keep rules for those as well.
7. **Test it:** on the phone, with Wi-Fi off and Tailscale on, open the address from step 5 and sign in.

   **Address not found, although Tailscale is connected?** A browser with its own secure DNS setting asks the internet for the name instead of Tailscale, and the internet doesn't know it. Firefox's DNS over HTTPS does this, and other browsers' "secure DNS" options can too. Turn the setting off in that browser, or add an exception for `ts.net` where the browser offers one.
8. **Your coding agent on another computer:** with Tailscale on there, re-run the installer in your code project, downloading it from the new address so it defaults to that address. It keeps your token and project. An agent on the server itself can keep the address it has.

   macOS / Linux:

   ```bash
   curl -fsSL https://pm.tail1234.ts.net/integration/install.mjs -o /tmp/pm-install.mjs && node /tmp/pm-install.mjs
   ```

   Windows (PowerShell):

   ```powershell
   irm https://pm.tail1234.ts.net/integration/install.mjs -OutFile $env:TEMP\pm-install.mjs; node $env:TEMP\pm-install.mjs
   ```

   **Or keep the home address and add Tailscale as a fallback**, for a computer that's often at home. In the code project's `.pm.json`, keep `url` and add the Tailscale address under `fallbackUrls`. The agent's `pm` tool tries the addresses in order, so at home it uses the home address and away it uses Tailscale:

   ```json
   { "url": "http://192.168.1.20:8080", "fallbackUrls": ["https://pm.tail1234.ts.net"], "token": "pm_...", "project": "APP" }
   ```

   Edit the file in a text editor; it holds your token, so don't paste its contents anywhere. The installer keeps `fallbackUrls` when you re-run it. An agent on the server itself doesn't need a fallback, because both addresses lead to the same app there.
   - **The trade-off:** away from home, `pm` asks the home address first. Before it sends the token, it checks that the Project Manager answers there. A device on another network that is at the same address and pretends to be the Project Manager could still get the token, because plain HTTP can't prove who's answering. Put the Tailscale address first (as `url`) if that matters to you; it works at home too.
   - **When no address answers** (say, while the server restarts), `pm` saves changes to tasks and time tracking and sends them once it can. See "Several addresses, and offline" in the README.

To drop a lost device, remove it on the admin console's Machines page, and revoke its API token in **Settings** (under its project's **API tokens**).
