const SSH_SCP_LIKE = /^(?:[^@/\s]+@)?([^/:]+):(.+)$/u
const URL_LIKE = /^([a-z][a-z0-9+.-]*):\/\/(?:[^@/\s]+@)?([^/:]+)(?::\d+)?\/(.+)$/iu

/**
 * Reduce a Git remote to the identity that matters for pinning:
 * lowercase host plus repository path, without transport details.
 *
 * SSH, HTTPS and HTTP forms of the same repository collapse to one identity,
 * so a transport rewrite (for example `url.<ssh>.insteadOf https://github.com/`)
 * does not look like a different upstream.
 */
export function describeRemoteIdentity(remote) {
  if (typeof remote !== 'string') return null
  const value = remote.trim()
  if (value === '') return null

  const urlMatch = value.match(URL_LIKE)
  if (urlMatch) {
    const host = (urlMatch[2] ?? '').toLowerCase()
    const path = normalizePath(urlMatch[3] ?? '')
    return host === '' || path === '' ? null : `${host}/${path}`
  }

  const scpMatch = value.match(SSH_SCP_LIKE)
  if (scpMatch) {
    const host = (scpMatch[1] ?? '').toLowerCase()
    const path = normalizePath(scpMatch[2] ?? '')
    return host === '' || path === '' ? null : `${host}/${path}`
  }

  return null
}

/**
 * True when two remotes point at the same repository, regardless of transport.
 */
export function sameRemoteIdentity(left, right) {
  const leftIdentity = describeRemoteIdentity(left)
  const rightIdentity = describeRemoteIdentity(right)
  return leftIdentity !== null && leftIdentity === rightIdentity
}

function normalizePath(path) {
  const trimmed = path.trim().replace(/^\/+/u, '').replace(/\/+$/u, '')
  return trimmed.replace(/\.git$/u, '')
}
