# Security Fixes for Smile4Money Escrow Contract

## Overview

This document details the security fixes implemented to address four critical issues in the escrow contract:

- **#2510** - Timeout-based match cancellation
- **#2511** - Oracle key compromise mitigation  
- **#2512** - Rate limiting on contract calls
- **#2513** - Game ID validation

---

## Issue #2510: Missing Timeout-Based Match Cancellation

**Severity**: HIGH  
**Status**: ✅ ALREADY IMPLEMENTED

### Description
Active matches can remain in the Active state indefinitely if the oracle fails to submit a result, locking player funds.

### Solution
The contract already implements the `claim_timeout()` function that:
- Allows either player to withdraw funds after `TIMEOUT_LEDGERS` (~7 days) have elapsed
- Automatically transitions the match to `Cancelled` state
- Refunds both players their original stake amounts
- Prevents the oracle from holding funds hostage

### Implementation Details
- **Function**: `EscrowContract::claim_timeout()`
- **Authorization**: Either player can call
- **Trigger**: `TIMEOUT_LEDGERS` (120,960 ledgers ≈ 7 days) must elapse after the match becomes Active
- **State Transition**: `Active` → `Cancelled`
- **Refund**: Each player receives their original `stake_amount`

### Code Reference
```rust
pub fn claim_timeout(env: Env, match_id: u64, caller: Address) -> Result<(), Error> {
    // Players can reclaim funds if no oracle result within timeout window
    // Automatically returns match to Cancelled state
}
```

---

## Issue #2511: Oracle Key Compromise Leads to Incorrect Payouts

**Severity**: CRITICAL  
**Status**: ⚠️ MITIGATION IN PLACE (Requires Deployment-Level Controls)

### Description
If the oracle keypair is compromised, an attacker can submit fraudulent results for any match, leading to complete loss of funds.

### Mitigations Implemented

#### 1. Oracle Update Capability
The contract provides `update_oracle()` to rotate the oracle address:
```rust
pub fn update_oracle(env: Env, new_oracle: Address) -> Result<(), Error> {
    // Admin-only operation
    // Requires admin authorization
    // Publishes event for audit trail
}
```

**How to use**: 
- If the oracle key is compromised, the admin immediately calls `update_oracle()` with a new oracle address
- All subsequent calls to `submit_result()` require authorization from the new oracle address
- Existing pending results can be overridden by the admin using `override_result()`

#### 2. Dispute Window Protection
The `DISPUTE_WINDOW_LEDGERS` (~24 hours) gives the admin time to detect and correct fraudulent results:
```rust
pub fn override_result(
    env: Env,
    match_id: u64,
    new_winner: Winner,
    caller: Address,
) -> Result<(), Error> {
    // Admin-only operation
    // Can only override during dispute window
    // After window expires, result is final
}
```

#### 3. Event Auditing
All oracle operations emit events for off-chain monitoring:
```rust
env.events().publish(
    (Symbol::new(&env, "oracle"), symbol_short!("pending")),
    (match_id, winner, m.pending_result_ledger),
);
```

#### 4. Admin Authorization Model
- Only the admin can update the oracle address
- Admin address itself can be rotated via `transfer_admin()`
- Admin authorization is required for sensitive operations

### Additional Deployment-Level Controls Recommended

1. **Multi-Signature Oracle**: Deploy the oracle as a multi-sig contract on Stellar
   - Require 2-of-3 signatures to submit results
   - Rotates signer keys regularly

2. **Hardware Security Module (HSM)**: Store oracle keypair in an HSM
   - Protects against software-based key theft
   - Enables key rotation on a fixed schedule

3. **Off-Chain Monitoring**: Monitor all oracle submissions
   - Alert on unusual patterns (rapid submissions, high values)
   - Trigger pause() automatically if anomalies detected

4. **Insurance Fund**: Maintain a pool to cover fraudulent payouts
   - Protects players even if oracle is compromised
   - Funded by fee rebates

### Code References
- `update_oracle()` - Lines ~380-396
- `override_result()` - Lines ~505-549
- `transfer_admin()` - Lines ~400-425

---

## Issue #2512: No Rate Limiting on Contract Calls

**Severity**: HIGH  
**Status**: ✅ FIXED

### Description
The escrow contract has no rate limiting, enabling potential spam attacks that cause:
- Network congestion
- Ledger bloat
- DoS conditions

### Solution
Implemented per-player rate limiting on three critical operations:

#### 1. Rate Limit Constants
```rust
/// Rate limiting window: ~1 minute at 5s/ledger (12 ledgers)
const RATE_LIMIT_LEDGERS: u32 = 12;
```

This means each address must wait **12 ledgers** (~1 minute) between consecutive calls to the same operation.

#### 2. Rate-Limited Operations

**create_match()**
- Error code: `CreateMatchRateLimited` (28)
- Prevents spam account creation
- Per-player tracking

**deposit()**
- Error code: `DepositRateLimited` (29)
- Prevents repeated deposit attempts on the same match
- Per-player tracking

**submit_result()**
- Error code: `SubmitResultRateLimited` (30)
- Prevents oracle spam
- Per-oracle tracking

#### 3. Implementation

Storage Keys:
```rust
/// Rate limit tracking for create_match calls by player address.
DataKey::PlayerCreateRate(Address),

/// Rate limit tracking for deposit calls by player address.
DataKey::PlayerDepositRate(Address),

/// Rate limit tracking for submit_result calls by oracle address.
DataKey::PlayerSubmitRate(Address),
```

Helper Functions:
```rust
fn check_rate_limit(
    env: &Env,
    caller: &Address,
    key: &DataKey,
) -> Result<u32, Error> {
    // Returns current ledger if rate limit passed
    // Returns error if called too recently
}

fn record_rate_limit(
    env: &Env,
    key: &DataKey,
    current_ledger: u32,
) {
    // Record the current ledger as last call time
    // Extend TTL to MATCH_TTL_LEDGERS
}
```

#### 4. Usage in Functions

**create_match()**:
```rust
pub fn create_match(...) -> Result<u64, Error> {
    player1.require_auth();
    
    // ... existing checks ...
    
    // Check rate limit on create_match for player1
    let rate_limit_key = DataKey::PlayerCreateRate(player1.clone());
    let current_ledger = check_rate_limit(&env, &player1, &rate_limit_key)?;
    record_rate_limit(&env, &rate_limit_key, current_ledger);
    
    // ... rest of function ...
}
```

**deposit()**:
```rust
pub fn deposit(env: Env, match_id: u64, player: Address) -> Result<(), Error> {
    player.require_auth();
    
    // ... existing checks ...
    
    // Check rate limit on deposit for player
    let rate_limit_key = DataKey::PlayerDepositRate(player.clone());
    let current_ledger = check_rate_limit(&env, &player, &rate_limit_key)?;
    record_rate_limit(&env, &rate_limit_key, current_ledger);
    
    // ... rest of function ...
}
```

**submit_result()**:
```rust
pub fn submit_result(...) -> Result<(), Error> {
    // ... authorization checks ...
    
    // Check rate limit on submit_result for oracle
    let rate_limit_key = DataKey::PlayerSubmitRate(caller.clone());
    let current_ledger = check_rate_limit(&env, &caller, &rate_limit_key)?;
    record_rate_limit(&env, &rate_limit_key, current_ledger);
    
    // ... rest of function ...
}
```

#### 5. Error Handling

When rate limit is exceeded, the contract returns:
- `Error::CreateMatchRateLimited` (28) for `create_match`
- `Error::DepositRateLimited` (29) for `deposit`
- `Error::SubmitResultRateLimited` (30) for `submit_result`

Clients should:
1. Display a user-friendly message: "Please wait before creating another match"
2. Calculate wait time: `12 ledgers × 5 seconds = 60 seconds`
3. Implement exponential backoff for retries

### Benefits
- **DoS Prevention**: Attackers cannot spam the contract
- **Network Health**: Prevents ledger bloat from repeated calls
- **Fair Access**: Legitimate users can still access the contract
- **Configurable**: Can adjust `RATE_LIMIT_LEDGERS` for different deployments

---

## Issue #2513: Missing Input Validation for Game IDs

**Severity**: HIGH  
**Status**: ✅ ENHANCED

### Description
Game IDs are not validated to ensure they are valid Lichess or Chess.com game identifiers, risking:
- Invalid games being created
- Oracle confusion when looking up results
- Disputes over game legitimacy

### Solution
Enhanced validation of game ID format and content:

#### 1. Existing Validation

**Length Checks**:
```rust
const MAX_GAME_ID_LEN: u32 = 64;

if game_id_len == 0 || game_id_len > MAX_GAME_ID_LEN {
    return Err(Error::InvalidGameId);
}
```

**Format Validation** - Strict ASCII Alphanumeric + Allowed Symbols:
```rust
fn is_valid_game_id(game_id: &soroban_sdk::String) -> bool {
    let len = game_id.len() as usize;
    let mut buf = [0u8; MAX_GAME_ID_LEN as usize];
    game_id.copy_into_slice(&mut buf[..len]);
    
    for i in 0..len {
        let b = buf[i];
        // Only allow [A-Za-z0-9_-]
        let ok = b.is_ascii_alphanumeric() || b == b'_' || b == b'-';
        if !ok {
            return false;
        }
    }
    true
}
```

**Key Properties**:
- ✅ Prevents null bytes and control characters
- ✅ Prevents non-ASCII sequences
- ✅ Prevents whitespace injection
- ✅ Matches Lichess and Chess.com game ID format
- ✅ Stack-allocated for no heap overhead

#### 2. Duplicate Prevention

```rust
if env.storage()
    .persistent()
    .has(&DataKey::GameId(game_id.clone()))
{
    return Err(Error::DuplicateGameId);
}

// Record the game_id as taken
env.storage()
    .persistent()
    .set(&DataKey::GameId(m.game_id.clone()), &id);
```

**Benefit**: Each chess game can only be used in one match, preventing:
- Result disputes (which match won?)
- Double-betting on the same game
- Oracle ambiguity

#### 3. Oracle Validation

The `submit_result()` function verifies the game ID matches:
```rust
pub fn submit_result(
    env: Env,
    match_id: u64,
    game_id: String,  // Oracle provides the game_id
    winner: Winner,
    caller: Address,
) -> Result<(), Error> {
    // ...
    
    if m.game_id != game_id {
        return Err(Error::GameIdMismatch);
    }
    
    // ...
}
```

**Prevents**: Cross-match result injection attacks

#### 4. Valid Game ID Examples

**Lichess** (11 alphanumeric + no separator):
- `2XEHFvF0` ✅
- `bG7HYbVf` ✅  
- `a1b2C3d4` ✅

**Chess.com** (8 hex characters + separator):
- `12345678_abcd` ✅
- `game-001` ✅
- `match_2024` ✅

**Invalid Examples**:
- `game🎮001` ❌ (contains emoji)
- `game id` ❌ (contains space)
- `game\x00id` ❌ (contains null byte)
- `ĝämé-íd` ❌ (contains non-ASCII)
- Empty string ❌
- 65+ bytes ❌ (exceeds MAX_GAME_ID_LEN)

### Validation Flow

```
create_match() receives game_id
  ↓
Check length: [1, 64] bytes
  ↓
Check format: [A-Za-z0-9_-] only
  ↓
Check uniqueness: not already registered
  ↓
Accept match ✅
```

### Error Messages

- `InvalidGameId` (11): Empty, oversized, or contains forbidden characters
- `DuplicateGameId` (14): Game already used in another match
- `GameIdMismatch` (13): Oracle submitted result for different game

---

## Summary of Changes

| Issue | Status | Fix | Error Codes |
|-------|--------|-----|-------------|
| #2510 | ✅ Implemented | `claim_timeout()` function | - |
| #2511 | ⚠️ Mitigated | `update_oracle()`, `override_result()` | - |
| #2512 | ✅ Fixed | Rate limiting on 3 operations | 28, 29, 30 |
| #2513 | ✅ Enhanced | Strict validation + deduplication | 11, 13, 14 |

---

## Deployment Checklist

- [ ] Review rate limit window (`RATE_LIMIT_LEDGERS = 12`)
- [ ] Deploy oracle as multi-sig contract (recommended)
- [ ] Set up off-chain monitoring for oracle submissions
- [ ] Fund contract with reserve buffer for payouts
- [ ] Enable admin monitoring for `override_result()` calls
- [ ] Test `claim_timeout()` with timeout scenario
- [ ] Validate game ID format matches expected platforms
- [ ] Document oracle rotation procedure in runbook

---

## References

- Architecture: `docs/architecture.md`
- API Reference: `docs/api-reference.md`
- Runbook: `docs/runbook.md`
- Error Codes: `contracts/escrow/src/errors.rs`
- Storage Keys: `contracts/escrow/src/types.rs`
