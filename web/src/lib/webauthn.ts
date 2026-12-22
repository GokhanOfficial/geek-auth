/** WebAuthn ceremonies and the JSON shapes that Kratos exchanges. */

export function toBase64Url(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

interface DescriptorJson {
  id: string
  type: 'public-key'
  transports?: AuthenticatorTransport[]
}

type RequestJson = Omit<PublicKeyCredentialRequestOptions, 'challenge' | 'allowCredentials'> & {
  challenge: string
  allowCredentials?: DescriptorJson[]
}

type CreationJson = Omit<
  PublicKeyCredentialCreationOptions,
  'challenge' | 'user' | 'excludeCredentials'
> & {
  challenge: string
  user: { id: string; name: string; displayName: string }
  excludeCredentials?: DescriptorJson[]
}

const descriptors = (list: DescriptorJson[]) => list.map((c) => ({ ...c, id: fromBase64Url(c.id) }))

/** `passkey_challenge` node value → options for `navigator.credentials.get`. */
export function parseRequestOptions(json: string): PublicKeyCredentialRequestOptions {
  const { publicKey } = JSON.parse(json) as { publicKey: RequestJson }
  const { allowCredentials, challenge, ...rest } = publicKey
  return {
    ...rest,
    challenge: fromBase64Url(challenge),
    ...(allowCredentials ? { allowCredentials: descriptors(allowCredentials) } : {}),
  }
}

/** `passkey_create_data` node value → options for `navigator.credentials.create`. */
export function parseCreationOptions(json: string): PublicKeyCredentialCreationOptions {
  const { publicKey } = JSON.parse(json) as { publicKey: CreationJson }
  const { excludeCredentials, challenge, user, ...rest } = publicKey
  return {
    ...rest,
    challenge: fromBase64Url(challenge),
    user: { ...user, id: fromBase64Url(user.id) },
    ...(excludeCredentials ? { excludeCredentials: descriptors(excludeCredentials) } : {}),
  }
}

export function serializeAssertion(credential: PublicKeyCredential): string {
  const response = credential.response as AuthenticatorAssertionResponse
  return JSON.stringify({
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    response: {
      authenticatorData: toBase64Url(response.authenticatorData),
      clientDataJSON: toBase64Url(response.clientDataJSON),
      signature: toBase64Url(response.signature),
      userHandle: response.userHandle ? toBase64Url(response.userHandle) : '',
    },
  })
}

export function serializeAttestation(credential: PublicKeyCredential): string {
  const response = credential.response as AuthenticatorAttestationResponse
  return JSON.stringify({
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    response: {
      attestationObject: toBase64Url(response.attestationObject),
      clientDataJSON: toBase64Url(response.clientDataJSON),
    },
  })
}

export const passkeysSupported = () =>
  typeof window.PublicKeyCredential === 'function' && Boolean(navigator.credentials)

export async function autofillSupported(): Promise<boolean> {
  try {
    return passkeysSupported() && (await PublicKeyCredential.isConditionalMediationAvailable()) === true
  } catch {
    return false
  }
}

export async function getPasskey(
  challenge: string,
  options: { signal: AbortSignal; autofill?: boolean },
): Promise<string> {
  const credential = await navigator.credentials.get({
    publicKey: parseRequestOptions(challenge),
    signal: options.signal,
    ...(options.autofill ? { mediation: 'conditional' as const } : {}),
  })
  if (!credential) throw new DOMException('No credential', 'NotAllowedError')
  return serializeAssertion(credential as PublicKeyCredential)
}

export async function createPasskey(createData: string): Promise<string> {
  const credential = await navigator.credentials.create({ publicKey: parseCreationOptions(createData) })
  if (!credential) throw new DOMException('No credential', 'NotAllowedError')
  return serializeAttestation(credential as PublicKeyCredential)
}

export type PasskeyFailure = 'cancelled' | 'exists' | 'domain' | 'unsupported' | 'failed'

export function passkeyFailure(error: unknown): PasskeyFailure {
  const name = error instanceof Error || error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError' || name === 'AbortError' || name === 'TimeoutError') return 'cancelled'
  if (name === 'InvalidStateError') return 'exists'
  if (name === 'SecurityError') return 'domain'
  if (name === 'NotSupportedError' || name === 'ConstraintError') return 'unsupported'
  return 'failed'
}
