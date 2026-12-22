import type { MessageSchema } from './messages'

/** Remote Services (English; keys mirror `MessageSchema`) */
const en: MessageSchema = {
  title: 'Remote Services',
  refresh: 'Refresh',
  'error.body': 'Operation failed: {message}',

  'overview.relay': 'NAT traversal (relay)',
  'overview.wan': 'Remote access apps',
  'overview.probe': 'Relay connectivity',
  'overview.notTested': 'Not tested',
  'overview.emptyHint':
    'No NAT-traversal relay address yet. Set one up under “Generate NAT-traversal relay deploy commands”, then paste the print-addrs output into “Import relay addresses”.',

  'relay.state.configured': '{count} address(es) configured',
  'relay.state.empty': 'No NAT-traversal relay address imported yet',
  'relay.current.title': 'Current NAT-traversal configuration',
  'relay.current.addrs': 'Dialable addresses',
  'relay.current.peerId': 'PeerId',
  'relay.current.fingerprint': 'Fingerprint',
  'relay.current.verified': 'Verified locally',
  'relay.current.access': 'Access mode',
  'relay.current.accessOpen': 'Open',
  'relay.current.accessAllowlist': 'Allowlist',
  'relay.current.accessUnknown': 'Not provided',
  'relay.current.quota': 'Per-circuit limit',
  'relay.current.quotaValue': '{bytes} bytes / {secs} s',
  'relay.current.quotaUnknown': 'Not provided',
  'relay.current.version': 'Relay version',
  'relay.current.importedAt': 'Imported at',
  'relay.current.source': 'Source',
  'relay.current.sourceJson': 'print-addrs JSON',
  'relay.current.sourceText': 'print-addrs text',
  'relay.import.clear': 'Remove',
  'relay.import.removeConfirmTitle': 'Remove relay configuration?',
  'relay.import.removeConfirmBody':
    'This device will stop storing this relay address and cross-network connections that rely on it will drop. Re-import to restore it.',
  'relay.import.removeConfirmCancel': 'Cancel',
  'relay.import.removeConfirmOk': 'Remove',
  'relay.import.cleared': 'NAT-traversal relay address removed',
  'relay.import.clearFailed': 'Remove failed: please retry',
  'relay.import.loadFailed':
    'The stored NAT-traversal configuration cannot be parsed (old version or manual edit). It was not cleared automatically; import again or remove it explicitly.',

  'relay.deploy.title': 'Generate NAT-traversal relay deploy commands',
  'relay.deploy.advertise': 'Public host / IP',
  'relay.deploy.advertisePlaceholder': 'relay.example.com',
  'relay.deploy.port': 'Public port',
  'relay.deploy.version': 'Image version',
  'relay.deploy.mode.compose': 'Docker Compose',
  'relay.deploy.mode.docker': 'Docker run',
  'relay.deploy.mode.systemd': 'systemd',
  'relay.deploy.emptyHint':
    'Enter the public host / IP to generate deploy commands (only domain names or IP literals).',
  'relay.deploy.copy': 'Copy commands',
  'relay.deploy.copied': 'Deploy commands copied',
  'relay.deploy.copyFailed': 'Copy failed: select the generated text manually',
  'relay.deploy.download': 'Download compose',
  'relay.deploy.downloadFailed': 'Download is unavailable here: copy the text and save it manually',
  'relay.deploy.downloaded': 'docker-compose.yml saved',
  'relay.deploy.downloadCancelled': 'Save cancelled',
  'relay.deploy.invalidAdvertise':
    'Invalid public host / IP: only domain names or IP literals, without paths or spaces',
  'relay.deploy.invalidPort': 'Invalid port: must be an integer between 1 and 65535',
  'relay.deploy.invalidTag':
    'Invalid image version: only Docker tag characters (letters / digits / _ . -)',

  'relay.import.title': 'Import NAT-traversal relay addresses',
  'relay.import.placeholder':
    'Paste print-addrs --json output, or one multiaddr per line (e.g. /dns4/relay.example.com/tcp/4001/p2p/12D3KooW…)',
  'relay.import.submit': 'Import and save',
  'relay.import.success': 'NAT-traversal relay address saved',
  'relay.import.saveFailed':
    'Address parsed, but saving failed: check host storage permission and retry',

  'relay.error.empty': 'Nothing to import: paste print-addrs JSON or address text',
  'relay.error.json': 'JSON parse failed: make sure the full print-addrs --json output is pasted',
  'relay.error.version': 'Unsupported import payload version: this app only accepts v1',
  'relay.error.kind': 'Wrong payload kind: not a wasmnest-relay import payload',
  'relay.error.peerId': 'PeerId is not a valid ed25519 libp2p PeerId',
  'relay.error.fingerprintMissing':
    'Payload has no peer_id_sha256 fingerprint; the relay identity cannot be verified',
  'relay.error.fingerprintMismatch':
    'Fingerprint does not match the locally recomputed value: the payload may be tampered with or from another version',
  'relay.error.controlProtocol':
    'Control protocol mismatch: this app requires /wasmnest/relay-control/1',
  'relay.error.addrs': 'Address list is empty or exceeds the limit',
  'relay.error.addrShape':
    'Invalid address: only /ip4|ip6|dns/tcp/<port>/p2p/<PeerId> relay base addresses are accepted (/p2p-circuit addresses are dial targets, not relay addresses)',
  'relay.error.addrPeer': 'The PeerId inside the address does not match the payload peer_id',
  'relay.error.multiPeer':
    'Addresses point at different relay PeerIds: import one relay at a time',
  'relay.error.metadata': 'A metadata line appears twice with different values',
  'relay.error.access': 'Invalid access mode: only open / allowlist',
  'relay.error.quota':
    'Invalid quota fields: max_circuit_bytes / max_circuit_duration_secs must be non-negative integers',
  'relay.error.line': 'Unrecognized line: not a relay address or known metadata',
  'relay.error.crypto': 'WebCrypto is unavailable here; the PeerId fingerprint cannot be recomputed',

  'relay.probe.title': 'Check relay connectivity',
  'relay.probe.action': 'Check relay connectivity',
  'relay.probe.running': 'Checking…',
  'relay.probe.ok': 'Handshake succeeded',
  'relay.probe.empty': 'Import a NAT-traversal relay address before checking.',
  'relay.probe.unsupported':
    'This host does not expose the relay probe primitive (older host / not rebuilt). The page will not fake it; use the server-side self-check below.',
  'relay.probe.resultAddr': 'Probed address',
  'relay.probe.resultPeerId': 'PeerId seen in handshake',
  'relay.probe.resultRtt': 'RTT',
  'relay.probe.resultRttUnknown': 'not available (peer lacks ping or timed out; reachability already proven)',
  'relay.probe.resultHandshake': 'Handshake',
  'relay.probe.resultCheckedAt': 'Checked at',
  'relay.probe.errorUnreachable':
    'Relay unreachable: nothing listening / firewall / DNS / stale address — see detail below.',
  'relay.probe.errorIdentity':
    'Identity mismatch: the PeerId seen in the handshake differs from the pinned one — stop using these addresses (possible substitution).',
  'relay.probe.errorAddress':
    'Invalid address: expected saved addresses shaped `.../tcp/<port>/p2p/<relay PeerId>`.',
  'relay.probe.errorRateLimited': 'Probing too often: wait for the previous run (2s cooldown).',
  'relay.probe.errorNotConfigured':
    'No NAT-traversal relay address to probe: import the `print-addrs` output first.',
  'relay.probe.errorPermission': 'This app was not granted tunnel:probe, so it cannot probe.',
  'relay.probe.errorUnknown': 'Probe failed (unrecognized error code — see detail below).',

  'wan.title': 'Remote access registry',
  'wan.empty': 'No app has registered for remote access yet; apps appear here after they self-register.',
  'wan.switchLabel': 'Remote access',
  'wan.state.allowed': 'Allowed',
  'wan.state.blocked': 'Blocked',
  'wan.noneAllowed':
    'A NAT-traversal relay is configured, but no app currently allows remote access: apps stay reachable on the LAN and the remote entry stays closed.',
  'wan.orphanTitle': 'Stale entries',
  'wan.orphanHint':
    '{count} app(s) left a remote-access policy in the registry but are no longer installed. They no longer affect any app; you can remove these entries.',
  'wan.orphanClear': 'Clear stale entries',
  'wan.orphanCleared': 'Cleared {count} stale registry entries',
  'wan.orphanConfirmTitle': 'Clear stale entries?',
  'wan.orphanConfirmBody':
    'This removes {count} registry entries for apps that are no longer installed. This cannot be undone.',
  'wan.orphanConfirmCancel': 'Cancel',
  'wan.orphanConfirmOk': 'Clear',
  'wan.hostsUnavailable':
    'The host app list is unavailable, so all registry entries are shown; installed status cannot be determined.',


  'scan.open': 'Scan to import',
  'scan.unavailable':
    'QR scanning is not available in this build yet. Copy the shared link or JSON text and paste it into the field above instead.',
  'scan.title': 'Scan remote service config',
  'scan.close': 'Close',
  'scan.retry': 'Retry',
  'scan.permission': 'Camera permission is missing. Allow camera access in system settings and retry.',
  'scan.failed': 'Camera failed to start. Check that the device camera is available.',
  'scan.hint': 'Place the remote service QR code inside the frame',
  'scan.hintSlow': 'No config QR code detected yet. Adjust distance or lighting.',
  'scan.invalid': 'This is not a valid remote service config QR code',
  'scan.version': 'This QR code version is newer than this app supports',
  'scan.confirmTitle': 'Import the scanned intranet-penetration config?',
  'scan.confirmBody':
    'The scanned relay addresses will be saved to this device and replace the current config.',
  'scan.confirmCancel': 'Cancel',
  'scan.confirmOk': 'Import and save',
  'scan.imported': 'Relay addresses imported from QR code',
  'scan.parseFailed': 'The QR payload cannot be converted into a valid relay config',
  'scan.roomHint':
    'The room code in this QR belongs to File Transfer; configure it separately in File Transfer settings.',
}

export default en