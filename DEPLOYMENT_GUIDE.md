# Deployment Guide: Security Fixes

## Overview

This guide provides step-by-step instructions for deploying the security fixes to testnet and mainnet.

## Pre-Deployment Checklist

### Code Review
- [ ] Review all changes in `IMPLEMENTATION_SUMMARY.md`
- [ ] Read security considerations in `SECURITY_FIXES.md`
- [ ] Verify no breaking changes to public API
- [ ] Check error code assignments don't conflict

### Testing
- [ ] Run all existing tests: `cargo test`
- [ ] Run rate limit tests (see Testing Guide below)
- [ ] Run integration tests on testnet
- [ ] Verify game ID validation with real Lichess/Chess.com IDs

### Documentation
- [ ] Update API reference with new error codes
- [ ] Update client libraries with error handling
- [ ] Notify players of rate limiting via dashboard
- [ ] Prepare runbook for oracle operations

---

## Phase 1: Testnet Deployment (Recommended)

### Step 1: Build the Contract

```bash
cd /workspaces/smile4money

# Build with Docker (recommended)
./scripts/build.sh

# Or build locally if Rust is available
cargo build --target wasm32-unknown-unknown --release
```

Output: `target/wasm32-unknown-unknown/release/escrow_contract.wasm`

### Step 2: Deploy to Testnet

Using Soroban CLI:
```bash
# Set testnet network
soroban network add --rpc-url https://soroban-testnet.stellar.org:443 --network-passphrase 'Test SDF Network ; September 2015' testnet

# Use testnet as default
soroban config network set testnet

# Build contract binary
cargo build --target wasm32-unknown-unknown --release

# Deploy contract
soroban contract deploy \
  --wasm target/wasm32-unknown-unknown/release/escrow_contract.wasm

# Returns: Contract ID (e.g., CDXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX)
```

### Step 3: Initialize Contract on Testnet

```bash
# Generate testnet addresses (or use existing)
ADMIN_ADDRESS=G... # Your admin address
ORACLE_ADDRESS=G... # Your oracle address
TOKEN_ADDRESS=G... # Test token address
SAFE_ADDRESS=G... # Safe drain address

# Initialize
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn initialize \
  --arg "{\"object\":{\"vec\":[{\"sym\":\"oracle\",\"obj\":{\"obj_key\":{\"sym\":\"account_id\"},\"obj_val\":{\"bytes\":\"$ORACLE_ADDRESS\"}}},{\"sym\":\"admin\",\"obj\":{\"obj_key\":{\"sym\":\"account_id\"},\"obj_val\":{\"bytes\":\"$ADMIN_ADDRESS\"}}},{\"sym\":\"token\",\"obj\":{\"obj_key\":{\"sym\":\"account_id\"},\"obj_val\":{\"bytes\":\"$TOKEN_ADDRESS\"}}},{\"sym\":\"safe_address\",\"obj\":{\"obj_key\":{\"sym\":\"account_id\"},\"obj_val\":{\"bytes\":\"$SAFE_ADDRESS\"}}}]}}"
```

### Step 4: Run Testnet Tests

#### Test 1: Rate Limit on create_match

```bash
# Player 1 creates a match
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn create_match \
  --arg "{\"player1\": \"G...\", \"player2\": \"G...\", ...}"

# Should succeed ✅

# Player 1 creates another match immediately
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn create_match \
  --arg "{\"player1\": \"G...\", \"player2\": \"G...\", ...}"

# Should fail with error 28 (CreateMatchRateLimited) ❌

# Wait ~1 minute (12 ledgers × 5 seconds)
sleep 60

# Player 1 creates another match
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn create_match \
  --arg "{\"player1\": \"G...\", \"player2\": \"G...\", ...}"

# Should succeed ✅
```

#### Test 2: Rate Limit on deposit

```bash
# Player 1 deposits
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn deposit \
  --arg "{\"match_id\": 0, \"player\": \"G...\"}"

# Should succeed ✅

# Player 1 tries to deposit again immediately (shouldn't happen in normal flow)
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn deposit \
  --arg "{\"match_id\": 0, \"player\": \"G...\"}"

# Should fail with error 29 (DepositRateLimited) ❌
```

#### Test 3: Rate Limit on submit_result

```bash
# Oracle submits result
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn submit_result \
  --arg "{\"match_id\": 0, \"game_id\": \"abc123\", ...}"

# Should succeed ✅

# Oracle tries to submit again immediately
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn submit_result \
  --arg "{\"match_id\": 1, \"game_id\": \"def456\", ...}"

# Should fail with error 30 (SubmitResultRateLimited) ❌
```

#### Test 4: Independent Rate Limits

```bash
# Player 1 creates a match
soroban contract invoke --id CDXXXXXXXXX --fn create_match ...
# Success ✅

# Player 1 deposits immediately (should work - different operation)
soroban contract invoke --id CDXXXXXXXXX --fn deposit ...
# Success ✅ (rate limits are independent)
```

#### Test 5: Game ID Validation

```bash
# Valid game ID: Lichess format
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn create_match \
  --arg "{\"game_id\": \"2XEHFvF0\", ...}"
# Success ✅

# Valid game ID: Chess.com format with dash
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn create_match \
  --arg "{\"game_id\": \"game-001\", ...}"
# Success ✅

# Invalid game ID: contains space
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn create_match \
  --arg "{\"game_id\": \"game id\", ...}"
# Error 11 (InvalidGameId) ❌

# Invalid game ID: contains emoji
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn create_match \
  --arg "{\"game_id\": \"game🎮\", ...}"
# Error 11 (InvalidGameId) ❌

# Invalid game ID: empty
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn create_match \
  --arg "{\"game_id\": \"\", ...}"
# Error 11 (InvalidGameId) ❌

# Invalid game ID: too long (> 64 bytes)
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn create_match \
  --arg "{\"game_id\": \"$(printf 'a%.0s' {1..65})\", ...}"
# Error 11 (InvalidGameId) ❌
```

#### Test 6: Timeout-Based Cancellation

```bash
# Create match
match_id=$(soroban contract invoke --id CDXXXXXXXXX --fn create_match ...)

# Both players deposit
soroban contract invoke --id CDXXXXXXXXX --fn deposit --arg "{\"match_id\": $match_id, ...}"

# Wait 7 days (or simulate with test-time)
# In testnet: use `soroban config set --test-time-warp 604800` (7 days in seconds)

# Player 1 calls claim_timeout
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn claim_timeout \
  --arg "{\"match_id\": $match_id, \"caller\": \"G...\"}"

# Should succeed - match transitions to Cancelled ✅
```

#### Test 7: Oracle Rotation

```bash
# Get current oracle
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn get_oracle

# Returns: G... (current oracle)

# Admin rotates oracle
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn update_oracle \
  --arg "{\"new_oracle\": \"G...\"}"

# Should emit event and succeed ✅

# Verify new oracle
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn get_oracle

# Returns: G... (new oracle)

# Old oracle tries to submit result
soroban contract invoke \
  --id CDXXXXXXXXX \
  --fn submit_result \
  --arg "{...}"

# Error: Unauthorized ❌
```

### Step 5: Monitor Testnet

```bash
# Watch for rate limit errors (28, 29, 30)
soroban contract events \
  --id CDXXXXXXXXX \
  --cursor 0

# Check for any InvalidGameId errors (11)
soroban contract events \
  --id CDXXXXXXXXX \
  --cursor 0 | grep "11"

# Monitor successful operations
soroban contract events \
  --id CDXXXXXXXXX \
  --cursor 0 | grep "match"
```

---

## Phase 2: Mainnet Deployment

### Pre-Mainnet Checklist

- [ ] All testnet tests passed
- [ ] No false positives on rate limiting
- [ ] Game ID validation working as expected
- [ ] Security audit completed (recommended)
- [ ] Mainnet coordinates with oracle service
- [ ] Player communication sent about rate limits
- [ ] Monitoring alerts configured

### Step 1: Build Release Binary

```bash
cargo build --target wasm32-unknown-unknown --release --locked
```

Verify deterministic build:
```bash
# Build twice and verify identical output
sha256sum target/wasm32-unknown-unknown/release/escrow_contract.wasm > build1.txt
cargo clean
cargo build --target wasm32-unknown-unknown --release --locked
sha256sum target/wasm32-unknown-unknown/release/escrow_contract.wasm > build2.txt
diff build1.txt build2.txt  # Should show no differences
```

### Step 2: Deploy to Mainnet

```bash
# Set mainnet network
soroban network add \
  --rpc-url https://soroban-mainnet.stellar.org:443 \
  --network-passphrase 'Public Global Stellar Network ; September 2015' \
  mainnet

# Deploy contract
soroban contract deploy \
  --wasm target/wasm32-unknown-unknown/release/escrow_contract.wasm \
  --network mainnet
```

### Step 3: Migrate Existing Data (If Applicable)

For fresh deployment: No migration needed.

For updating existing contract: Work with Stellar team on contract upgrade procedures.

### Step 4: Monitor Mainnet

#### Set Up Alerts

```bash
# Monitor for error code 28 (CreateMatchRateLimited)
# Alert if more than 10 occurrences in 1 hour
# This might indicate legitimate high volume or attack attempts

# Monitor for error code 11 (InvalidGameId)
# Alert if any occur - might indicate client bug or attack

# Monitor for error code 30 (SubmitResultRateLimited)
# Alert if oracle is being rate limited - might indicate bug
```

#### Dashboard Metrics

Track in your monitoring system:
- Successful match creations per hour
- Failed matches due to rate limiting per hour
- Average time between create_match calls per player
- Failed deposit attempts (should be rare)
- Oracle submission frequency

### Step 5: Player Communication

Send email to all active players:

```
Subject: Smile4Money Security Update - Rate Limiting

Dear Players,

We've deployed important security updates to prevent network spam attacks.

New Rate Limiting:
- Create Match: Wait ~1 minute between creating new matches
- Deposit: Wait ~1 minute between deposits
- These are independent limits - depositing doesn't block match creation

Error Codes:
- If you see error "28": Wait before creating another match
- If you see error "29": You tried to deposit too quickly
- If you see error "30": This is an oracle issue (contact us)

What to do if rate limited:
1. Wait about 1 minute
2. Try again
3. Contact support if issues persist

Enhanced Game ID Validation:
- Game IDs must be valid Lichess or Chess.com IDs
- Invalid IDs are rejected immediately
- Prevents disputes about game legitimacy

Questions? Contact support@smile4money.com
```

---

## Rollback Procedure

If critical issue is discovered:

### Testnet Rollback
1. Deploy previous contract version
2. Notify test users
3. Resume testing

### Mainnet Rollback
1. Deploy previous contract version
2. Send public notification
3. Address issue in development
4. Re-test on testnet
5. Deploy fixed version

---

## Post-Deployment Verification

### 1 Hour After Deployment

- [ ] No increase in error rate
- [ ] Rate limit errors appearing as expected
- [ ] No false positives
- [ ] Oracle submitting results normally

### 24 Hours After Deployment

- [ ] All metrics normal
- [ ] Player experience improved (no spam)
- [ ] No support tickets about rate limiting confusion
- [ ] Monitoring alerts all green

### 1 Week After Deployment

- [ ] Analyze rate limit patterns
- [ ] Verify no spam attacks occurred
- [ ] Adjust RATE_LIMIT_LEDGERS if needed
- [ ] Document lessons learned

---

## Troubleshooting

### "CreateMatchRateLimited" Appearing Too Often

**Possible Causes**:
1. RATE_LIMIT_LEDGERS too high
2. Users misunderstanding (creating many matches intentionally)
3. Bots/attacks

**Solution**:
- If legitimate traffic: Reduce RATE_LIMIT_LEDGERS
- If attacks: Increase to 50+ ledgers
- Monitor patterns over time

### Game ID Validation Rejecting Valid IDs

**Possible Causes**:
1. Lichess/Chess.com changed ID format
2. New platform not supported

**Solution**:
1. Update `is_valid_game_id()` function
2. Add new platform support
3. Redeploy contract

### Oracle Rate Limited When Submitting Results

**Possible Causes**:
1. Oracle bug causing duplicate submissions
2. RATE_LIMIT_LEDGERS too high for expected volume

**Solution**:
1. Investigate oracle service
2. If false positives: Reduce RATE_LIMIT_LEDGERS
3. Add oracle pre-flight checks

---

## Success Criteria

Deployment is successful when:

✅ No spam matches created  
✅ No network congestion increase  
✅ Rate limiting errors < 1% of transactions  
✅ Game ID validation working correctly  
✅ Timeout-based cancellation tested and working  
✅ Oracle rotation procedure documented and tested  
✅ Players understand rate limiting  
✅ No security incidents reported  

---

## References

- Security Fixes: `SECURITY_FIXES.md`
- Implementation Details: `IMPLEMENTATION_SUMMARY.md`
- Architecture: `docs/architecture.md`
- API Reference: `docs/api-reference.md`
- Error Codes: `contracts/escrow/src/errors.rs`
