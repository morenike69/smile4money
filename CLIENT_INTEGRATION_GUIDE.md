# Client Integration Guide: Security Fixes

## Overview

This guide explains how to integrate with the updated escrow contract, handling new rate limiting errors and game ID validation.

---

## Error Code Reference

### New Error Codes (v2.0)

| Code | Name | Meaning | Retry Strategy |
|------|------|---------|-----------------|
| 28 | CreateMatchRateLimited | Player created match too recently | Wait ~60 seconds |
| 29 | DepositRateLimited | Player deposited too recently | Wait ~60 seconds |
| 30 | SubmitResultRateLimited | Oracle submitted result too recently | Notify oracle (1 min wait) |

### Existing Error Codes (Unchanged)

| Code | Name | Meaning |
|------|------|---------|
| 1 | MatchNotFound | Match ID doesn't exist |
| 2 | AlreadyFunded | Player already deposited |
| 3 | NotFunded | Match not fully funded |
| 4 | Unauthorized | Caller not authorized |
| 5 | InvalidState | Invalid state transition |
| 10 | InvalidAmount | Stake <= 0 |
| 11 | InvalidGameId | Game ID invalid format |
| 13 | GameIdMismatch | Oracle game_id mismatch |
| 14 | DuplicateGameId | Game already used |

---

## Handling Rate Limiting

### Strategy 1: Simple Wait Dialog

```typescript
async function createMatch(player1, player2, stake, token, gameId, platform) {
  try {
    const result = await contract.create_match(
      player1, player2, stake, token, gameId, platform
    );
    return result;
  } catch (error) {
    if (error.code === 28) { // CreateMatchRateLimited
      // Show dialog
      showDialog({
        title: "Please wait",
        message: "You can create another match in about 1 minute.",
        buttons: ["Ok"]
      });
      return null;
    }
    throw error;
  }
}
```

### Strategy 2: Exponential Backoff Retry

```typescript
async function createMatchWithRetry(
  player1, player2, stake, token, gameId, platform,
  maxRetries = 3,
  initialDelay = 1000
) {
  let delay = initialDelay;
  
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await contract.create_match(
        player1, player2, stake, token, gameId, platform
      );
    } catch (error) {
      if (error.code === 28 && attempt < maxRetries - 1) {
        // Rate limited - wait and retry
        console.log(`Rate limited. Waiting ${delay}ms...`);
        await sleep(delay);
        delay *= 2; // Exponential backoff
        continue;
      }
      throw error;
    }
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
```

### Strategy 3: Disable Button Until Ready

```typescript
class MatchCreator {
  constructor() {
    this.lastCreateTime = 0;
    this.rateLimitWindow = 12 * 5 * 1000; // 12 ledgers × 5s = 60s in ms
  }

  canCreate() {
    const now = Date.now();
    return now - this.lastCreateTime >= this.rateLimitWindow;
  }

  getWaitTime() {
    const now = Date.now();
    const elapsed = now - this.lastCreateTime;
    const remaining = Math.max(0, this.rateLimitWindow - elapsed);
    return Math.ceil(remaining / 1000); // seconds
  }

  async createMatch(player1, player2, stake, token, gameId, platform) {
    if (!this.canCreate()) {
      const wait = this.getWaitTime();
      throw new Error(
        `Please wait ${wait} seconds before creating another match`
      );
    }

    try {
      const result = await contract.create_match(
        player1, player2, stake, token, gameId, platform
      );
      this.lastCreateTime = Date.now();
      return result;
    } catch (error) {
      if (error.code === 28) {
        // Even if we calculated time wrong, record it now
        this.lastCreateTime = Date.now();
      }
      throw error;
    }
  }

  renderButton() {
    if (!this.canCreate()) {
      const wait = this.getWaitTime();
      return `<button disabled>Create Match (${wait}s)</button>`;
    }
    return `<button onClick={...}>Create Match</button>`;
  }
}
```

### Strategy 4: Display Wait Time

```typescript
function WaitForRateLimit({ errorCode, secondsRemaining, onRetry }) {
  if (errorCode !== 28 && errorCode !== 29 && errorCode !== 30) {
    return null;
  }

  const operationName = {
    28: "creating matches",
    29: "depositing stakes",
    30: "submitting results"
  }[errorCode];

  return (
    <div className="rate-limit-dialog">
      <p>
        You're {operationName} a bit too fast!
        Please wait {secondsRemaining} seconds.
      </p>
      <ProgressBar max={60} value={60 - secondsRemaining} />
      <button onClick={onRetry} disabled={secondsRemaining > 0}>
        Try Again
      </button>
    </div>
  );
}
```

---

## Game ID Validation

### Recommended Game ID Format

Both Lichess and Chess.com game IDs are supported:

```typescript
// Valid Lichess IDs (11 alphanumeric)
"2XEHFvF0"
"bG7HYbVf"
"a1b2C3d4"

// Valid Chess.com IDs (8 hex + separators)
"12345678_abcd"
"game-001"
"match_2024_round1"
```

### Client-Side Validation

Before sending to contract, validate on client:

```typescript
function isValidGameId(gameId) {
  // Length check
  if (!gameId || gameId.length === 0 || gameId.length > 64) {
    return false;
  }

  // Format check: only alphanumeric, dash, underscore
  const pattern = /^[A-Za-z0-9_-]+$/;
  return pattern.test(gameId);
}

function validateGameIdForPlatform(gameId, platform) {
  if (!isValidGameId(gameId)) {
    return { valid: false, error: "Invalid format" };
  }

  if (platform === "Lichess") {
    // Lichess IDs are typically 8-12 chars
    if (gameId.length < 8 || gameId.length > 12) {
      return {
        valid: false,
        error: "Lichess IDs are typically 8-12 characters"
      };
    }
  } else if (platform === "ChessDotCom") {
    // Chess.com allows dashes and underscores
    if (gameId.length < 8) {
      return {
        valid: false,
        error: "Chess.com game ID too short"
      };
    }
  }

  return { valid: true };
}

// Usage
const validation = validateGameIdForPlatform("2XEHFvF0", "Lichess");
if (!validation.valid) {
  showError(validation.error);
}
```

### Error Handling

```typescript
async function createMatchWithValidation(
  player1, player2, stake, token, gameId, platform
) {
  // Client-side validation first
  const validation = validateGameIdForPlatform(gameId, platform);
  if (!validation.valid) {
    showError(`Invalid game ID: ${validation.error}`);
    return;
  }

  try {
    return await contract.create_match(
      player1, player2, stake, token, gameId, platform
    );
  } catch (error) {
    if (error.code === 11) { // InvalidGameId
      showError("Invalid game ID format. Only [A-Za-z0-9_-] allowed.");
    } else if (error.code === 14) { // DuplicateGameId
      showError("This game is already being wagered on. Choose a different game.");
    }
    throw error;
  }
}
```

---

## Timeout-Based Cancellation Flow

### Detecting When Timeout is Available

```typescript
async function checkTimeoutStatus(matchId) {
  const match = await contract.get_match(matchId);
  
  if (match.state !== "Active") {
    return { available: false, reason: "Match not active" };
  }

  if (!match.activated_ledger) {
    return { available: false, reason: "Match not activated" };
  }

  const currentLedger = await getCurrentLedger();
  const timeoutLedgers = await contract.get_timeout_ledgers();
  const ledgersSinceActive = currentLedger - match.activated_ledger;

  if (ledgersSinceActive >= timeoutLedgers) {
    return { available: true, reason: "Timeout reached" };
  }

  const remainingLedgers = timeoutLedgers - ledgersSinceActive;
  const remainingSeconds = remainingLedgers * 5; // ~5 seconds per ledger

  return {
    available: false,
    reason: `Timeout available in ~${Math.ceil(remainingSeconds / 60)} minutes`,
    remainingSeconds
  };
}
```

### Timeout Countdown Timer

```typescript
function TimeoutCountdown({ matchId, onTimeoutReady }) {
  const [status, setStatus] = useState(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    // Check every 10 seconds
    const interval = setInterval(async () => {
      try {
        const status = await checkTimeoutStatus(matchId);
        setStatus(status);

        if (status.available && !updating) {
          onTimeoutReady(matchId);
        }
      } catch (error) {
        console.error("Failed to check timeout status:", error);
      }
    }, 10000);

    return () => clearInterval(interval);
  }, [matchId, onTimeoutReady, updating]);

  if (!status) return <div>Loading...</div>;

  if (status.available) {
    return (
      <div className="timeout-available">
        <p>Oracle timeout has been reached!</p>
        <button onClick={() => claimTimeout(matchId)}>
          Reclaim Your Stake
        </button>
      </div>
    );
  }

  return (
    <div className="timeout-countdown">
      <p>{status.reason}</p>
      {status.remainingSeconds && (
        <ProgressBar
          max={status.remainingSeconds}
          value={status.remainingSeconds}
        />
      )}
    </div>
  );
}

async function claimTimeout(matchId) {
  try {
    setUpdating(true);
    await contract.claim_timeout(matchId, playerAddress);
    showSuccess("Stake reclaimed successfully!");
    // Refresh match status
  } catch (error) {
    if (error.code === 21) { // MatchTimedOut
      showError("Timeout has not been reached yet. Please wait.");
    } else {
      showError(`Failed to claim timeout: ${error.message}`);
    }
  } finally {
    setUpdating(false);
  }
}
```

---

## Oracle Integration

### Detecting Rate Limits

```typescript
class OracleClient {
  constructor(contractClient) {
    this.contract = contractClient;
    this.lastSubmitTime = 0;
    this.rateLimitWindow = 12 * 5 * 1000; // 60 seconds in ms
  }

  async submitResult(matchId, gameId, winner) {
    const now = Date.now();
    const timeSinceLastSubmit = now - this.lastSubmitTime;

    if (timeSinceLastSubmit < this.rateLimitWindow) {
      const waitTime = Math.ceil(
        (this.rateLimitWindow - timeSinceLastSubmit) / 1000
      );
      throw new Error(
        `Rate limited. Please wait ${waitTime} seconds.`
      );
    }

    try {
      const result = await this.contract.submit_result(
        matchId, gameId, winner, this.oracleAddress
      );
      this.lastSubmitTime = Date.now();
      return result;
    } catch (error) {
      if (error.code === 30) { // SubmitResultRateLimited
        this.lastSubmitTime = Date.now();
        // Trigger alert
        this.notifyRateLimited(matchId);
      }
      throw error;
    }
  }

  notifyRateLimited(matchId) {
    // Send alert to operations team
    console.error(
      `Oracle rate limited on match ${matchId}. ` +
      `Check for submission errors or high volume.`
    );
  }

  getSubmissionQueueStatus() {
    const now = Date.now();
    const timeSinceLastSubmit = now - this.lastSubmitTime;
    return {
      canSubmit: timeSinceLastSubmit >= this.rateLimitWindow,
      waitSeconds: Math.ceil(
        Math.max(0, this.rateLimitWindow - timeSinceLastSubmit) / 1000
      ),
      nextAvailableAt: new Date(
        this.lastSubmitTime + this.rateLimitWindow
      ).toISOString()
    };
  }
}
```

---

## Admin Operations

### Oracle Rotation on Compromise

```typescript
class AdminOperations {
  constructor(contractClient, adminAddress) {
    this.contract = contractClient;
    this.admin = adminAddress;
  }

  async rotateOracle(newOracleAddress) {
    try {
      const result = await this.contract.update_oracle(
        newOracleAddress,
        this.admin
      );

      // Log event for audit trail
      this.logOracleRotation(newOracleAddress);

      return result;
    } catch (error) {
      if (error.code === 4) { // Unauthorized
        throw new Error("Only admin can rotate oracle");
      }
      throw error;
    }
  }

  async overrideResultDuringDisputeWindow(matchId, newWinner) {
    try {
      return await this.contract.override_result(
        matchId, newWinner, this.admin
      );
    } catch (error) {
      if (error.code === 20) { // DisputeWindowActive
        throw new Error("Dispute window has expired. Cannot override.");
      }
      throw error;
    }
  }

  logOracleRotation(newOracleAddress) {
    console.log(
      `[AUDIT] Oracle rotated by ${this.admin} ` +
      `to ${newOracleAddress} at ${new Date().toISOString()}`
    );

    // Send to audit log service
    sendToAuditLog({
      event: "oracle_rotation",
      admin: this.admin,
      newOracle: newOracleAddress,
      timestamp: new Date().toISOString()
    });
  }
}
```

---

## TypeScript Definitions

```typescript
interface ContractErrorResponse {
  code: number;
  name: string;
  message: string;
}

interface RateLimitError {
  code: 28 | 29 | 30;
  operation: "create_match" | "deposit" | "submit_result";
  waitSeconds: number;
}

interface GameIdValidationResult {
  valid: boolean;
  error?: string;
}

interface TimeoutStatus {
  available: boolean;
  reason: string;
  remainingSeconds?: number;
}

interface Match {
  id: number;
  player1: string;
  player2: string;
  stake_amount: string;
  token: string;
  game_id: string;
  platform: "Lichess" | "ChessDotCom";
  state: "Pending" | "Active" | "PendingResult" | "Completed" | "Cancelled";
  player1_deposited: boolean;
  player2_deposited: boolean;
  created_ledger: number;
  activated_ledger?: number;
  pending_result_ledger?: number;
  pending_winner?: "Player1" | "Player2" | "Draw";
  cancelled_ledger?: number;
  completed_ledger?: number;
}
```

---

## Testing

### Unit Test Example

```typescript
describe("Rate Limiting", () => {
  let contract;
  let player1, player2, oracle;

  beforeEach(() => {
    // Setup
    contract = new EscrowContract();
    player1 = generateAddress();
    player2 = generateAddress();
    oracle = generateAddress();
  });

  test("create_match succeeds on first call", async () => {
    const result = await contract.create_match(
      player1, player2, 100, "USDC", "game123", "Lichess"
    );
    expect(result).toBeDefined();
  });

  test("create_match fails on second call within window", async () => {
    // First call
    await contract.create_match(
      player1, player2, 100, "USDC", "game123", "Lichess"
    );

    // Second call immediately
    expect(() =>
      contract.create_match(
        player1, player2, 100, "USDC", "game456", "Lichess"
      )
    ).toThrow(createErrorWithCode(28));
  });

  test("create_match succeeds after rate limit window", async () => {
    // First call
    await contract.create_match(
      player1, player2, 100, "USDC", "game123", "Lichess"
    );

    // Wait for window
    await sleep(60000);

    // Second call after window
    const result = await contract.create_match(
      player1, player2, 100, "USDC", "game456", "Lichess"
    );
    expect(result).toBeDefined();
  });

  test("game_id validation rejects invalid formats", async () => {
    expect(() =>
      contract.create_match(
        player1, player2, 100, "USDC", "game id", "Lichess"
      )
    ).toThrow(createErrorWithCode(11));

    expect(() =>
      contract.create_match(
        player1, player2, 100, "USDC", "", "Lichess"
      )
    ).toThrow(createErrorWithCode(11));
  });

  test("duplicate game_id is rejected", async () => {
    // First match
    await contract.create_match(
      player1, player2, 100, "USDC", "game123", "Lichess"
    );

    // Second match with same game_id
    expect(() =>
      contract.create_match(
        player1, player2, 100, "USDC", "game123", "Lichess"
      )
    ).toThrow(createErrorWithCode(14));
  });
});
```

---

## Troubleshooting Guide

### "CreateMatchRateLimited" Error

**Cause**: Player created a match less than 1 minute ago

**Solution**:
1. Wait ~60 seconds
2. Try again
3. Check client clock synchronization

### "InvalidGameId" Error

**Cause**: Game ID contains invalid characters

**Solution**:
1. Use only: A-Z, a-z, 0-9, dash (-), underscore (_)
2. Validate client-side before sending
3. Copy game ID directly from Lichess/Chess.com

### "DuplicateGameId" Error

**Cause**: This game is already being wagered on

**Solution**:
1. Choose a different game
2. Wait for existing match to complete
3. Contact support if game ID was entered incorrectly

### Oracle Not Submitting Results

**Cause**: Oracle rate limited or compromised

**Solution**:
1. Check oracle submission queue status
2. If compromised: Admin rotates oracle immediately
3. During dispute window: Admin can override result
4. Players can claim timeout after 7 days

---

## References

- Error Codes: See `contracts/escrow/src/errors.rs`
- Security Fixes: See `SECURITY_FIXES.md`
- Deployment: See `DEPLOYMENT_GUIDE.md`
- API Reference: See `docs/api-reference.md`
