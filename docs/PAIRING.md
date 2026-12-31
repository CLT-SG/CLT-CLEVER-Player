# Remote pairing

CLEVER-Player connects outbound to the CLEVER-Service URL entered by the operator. It does not generate its own pairing code.

## Setup

1. Enter the CLEVER-Service URL, for example `https://clever.closed-loop.biz`.
2. The player checks the server identity and TLS certificate. Certificate validation stays on. A self-signed certificate can be trusted only after the operator confirms the fingerprint.
3. After a successful check, the player requests a pairing session and displays the six-digit code returned by CLEVER-Service.
4. An administrator enters that code in CLEVER-Service **Admin → Device Management → Pairing**.
5. After approval, the player stores the issued device credentials and opens the registered player interface.

A public hostname entered without a scheme uses HTTPS on port 443. A private LAN address entered without a scheme keeps the local HTTP default.

## Server switch

**Change server** asks for confirmation, disconnects from the current CLEVER-Service, clears that server's credentials and pairing session, keeps the permanent 16-digit Device ID, and starts pairing against the new URL.

Heartbeat announcements do not replace the configured server URL.

If an administrator unregisters or deletes the player on CLEVER-Service, the next heartbeat or command poll is rejected. The player clears the stored credentials and returns to the pairing setup page. The permanent Device ID is kept.

## Credentials

Device credentials stay in the local device identity file with restricted permissions. The setup page shows the Device ID and hostname. It does not show device tokens.
