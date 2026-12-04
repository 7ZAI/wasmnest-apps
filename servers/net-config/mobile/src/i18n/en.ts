import base from '../../../desktop/src/i18n/en'
import type { MessageSchema } from './messages'

/** Remote Services (mobile, English): desktop copy + QR import additions */
const en: MessageSchema = {
  ...base,
  'scan.open': 'Scan to import',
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