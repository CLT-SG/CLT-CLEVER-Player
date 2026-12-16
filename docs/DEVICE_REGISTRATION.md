# CLEVER-Player device registration

## Identity

- Permanent 16-digit `deviceId` in `~/clever-console/device-id.json`, stored as a string.
- Existing UUID files are kept as `legacyDeviceId` so CLEVER Server can migrate the registered row.
- The Device ID does not change when the hostname, IP address, or network interface changes.
- The setup host field is the CLEVER Server address. Use the internet name, such as `clever.closed-loop.biz`, or the local address, such as `192.168.1.44`. The player hostname is shown separately and is not the CLEVER Server address.
- After the CLEVER Server host is saved, the operator starts pairing. CLEVER Server activates the device with the six-digit OTP shown on the player.
- After a device token is stored, startup skips the legacy “activation key is required” page. That page remains only for devices that are not registered and do not already have a matching serial key. Setup, activation, and playback windows fit the display work area.
- After registration, the player polls `POST /api/player/commands` so CLEVER Server can manage the wall without a fixed local IP.

## Setup and pairing

1. Start CLEVER-Player. The startup screen plays a short background animation, then setup opens if the device is not registered.
2. Confirm the Device ID, player hostname, LAN MAC, local IP, and network status.
3. Enter the CLEVER Server host. Use the internet name, for example `clever.closed-loop.biz`, or the local address, for example `192.168.1.44`.
4. Save the CLEVER Server host, then choose **Start pairing**.
5. The player shows a six-digit OTP. The code expires after five minutes. After the OTP appears, the left side shows the CLEVER Server Scan dialog screenshot. The sample uses display name Lobby Display and shows XXXXXX in the Six-digit OTP field. The live OTP stays on the right.
6. In CLEVER Server, open **Video Wall & Console**, choose **Scan Players**, and activate this Device ID with the OTP shown on the player.
7. Leave the player open until it reports that the device is registered. It then opens the assigned Video Wall or Console view.

The same setup screen is used on Windows and Ubuntu. The player connects outbound to CLEVER Server, so a player behind NAT does not need an inbound port forward.

## If setup or pairing fails

The setup screen shows a Troubleshooting panel with the failure and the next checks.

| Failure | What to check |
| --- | --- |
| Host name could not be resolved | Spelling of the CLEVER Server host, DNS, or use the local IP instead of an unresolved name. |
| Connection refused | CLEVER Server is running, the host and controller port are correct, and outbound access is allowed. |
| Could not reach CLEVER Server | Network cable or Wi-Fi, firewall, and whether a private LAN address is reachable from this player. |
| Certificate was not accepted | Certificate host name, expiry, and the player clock. |
| Pairing API not found | The host is CLEVER Server and that CLEVER Server version supports Device ID pairing. |
| OTP expired | Request a new OTP on the player and enter the new code in CLEVER Server. |
| Pairing locked | Wait for the lock to end, then request a new OTP. Do not retry the old code. |
| Device revoked | Re-pair from the CLEVER Server device details, then request a new OTP. |

## Flow

1. On startup the player **announces** to `POST /api/player/announce`.
2. Admin opens **Video Wall & Console** → **Scan Players** and registers the device as Video Wall or Console.
3. Player **claims** the one-time `deviceToken` via `POST /api/player/claim` (15-minute window).
4. **Heartbeat** (`SERVER.HEARTBEAT_INTERVAL`, default 30s) reports capabilities/monitors and applies desired config revisions.

## Local discovery endpoints

| Path | Purpose |
|------|---------|
| `GET :9000/api/health` | Reachability + `deviceId` |
| `GET :9000/api/deviceinfo` | Full device payload for admin scan |

## Roles

Server assigns `CTRL_TYPE` (`videowall` | `console`). The player never self-promotes.

### Runtime role changes

When CLEVER Server bumps `config_revision` with `desiredConfig.deviceRole`:

1. Heartbeat (or `POST :9000/api/config_sync`) receives the pending config.
2. Player writes `CTRL_TYPE`, reloads windows via `CreateConfig.checkSerial` (no full Electron restart).
3. Console → Video Wall hides/clears the Console window so interactive UI cannot linger.
4. Player acknowledges with `configAppliedRevision` + `appliedRole` only after runtime reload succeeds.
5. Applied revision is persisted in `device-id.json` so reconnects do not re-apply stale revisions incorrectly.

## Source catalogs (Video Wall / Console)

Assignable source lists for the `/templates` drawer and Console/Video Wall previewers are owned by **CLEVER Server** (`POST /api/sources/assignable`) with a shared server + Vue query cache and revision polling.

CLEVER-Player does **not** maintain a separate source-list cache. It loads Service preview URLs and applies incremental slot/config sync. Treat:

| Data | Freshness owner |
|------|-----------------|
| Source names / types / groups | CLEVER Server catalog + revision |
| Slot layout / playlist contents | `config_revision` / slot sync pushes |
| Live RFB / stream health | Per-slot connect + probe (not catalog cache) |

Do not persist VNC tokens or session credentials in content `CACHE_*` settings — that cache is for media files only.

## Limitations

- Display resolution changes are reported but not applied by the player (OS-managed).
- Global OSD Audio & Output can manage OS master volume/mute when host tools allow; application mute remains separate. Per-slot mute is unchanged.
