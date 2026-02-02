/**
 * Avina - Private Token Launch Platform
 *
 * Launch tokens on Pump.fun or LetsBonk with automatic fee distribution.
 * - 1 token per wallet limit
 * - Automatic fee splitting: Creator, Moonshot, Buyback/Burn
 * - Choose platform: Pump.fun (Token2022) or LetsBonk (SPL Token via Raydium)
 * - LetsBonk supports SOL or USD1 quote pairs
 *
 * @version 1.1.0
 */

const state = {
  metadata: {
    name: "Avina",
    description: "Private token launch platform with automatic fee distribution. Launch on Pump.fun or LetsBonk (SOL/USD1 pairs) with no dev supply. Fee split must total 100%: Buyback/Burn (min 10%), Creator, Lottery.",
    version: "1.1.0",
    content:"https://storage.proofnetwork.lol/avina.png",
    author: "ProofNetwork",
    functions: [
      "--- USER FUNCTIONS ---",
      "getProfile - Get user status, token info, fee balance, and Av Points (read-only)",
      "launchToken - Launch token on Pump.fun or LetsBonk (platform: 'pump'/'bonk', quotePair: 'SOL'/'USD1')",
      "checkFees - Check accumulated creator fees (VIEW ONLY - fees are auto-distributed)",
      "getMyToken - Get info about your launched token",
      "getLaunchWallet - Get your launch wallet address to fund",
      "transferAvPoints - Transfer Av Points to another wallet (requires signature, must be enabled)",
      "transferCreatorFees - Voluntarily transfer your creator fee rights to another wallet (requires signature)",
      "--- VIEW FUNCTIONS ---",
      "getTokenByMint - Get token info by mint address",
      "getStats - Platform statistics",
      "getAutomatedTokens - View all tokens with pools and lifetime totals",
      "getExploreTokens - Get tokens for explore page with full details (paginated)",
      "getClaimHistory - View fee claim history for a token",
      "getLotteryHistory - View lottery winner history for a token",
      "getBuybackHistory - View buyback/burn history for a token",
      "getAvPointsLeaderboard - Top Av Points holders (paginated)",
      "getPendingCreatorTransfers - View pending creator fee transfers (deployer only)",
      "getWalletsNeedingFunding - View wallets that need SOL to claim fees (deployer only)",
      "--- ADMIN FUNCTIONS ---",
      "lazyInit - Initialize state fields for live contract migrations (deployer only)",
      "togglePointTransfers - Enable/disable Av Points transfers (deployer only)",
      "stopAutomation - Disable all automation (deployer only)",
      "restartAutomation - Re-enable automation and restart timers (deployer only)",
      "ctoMigrate - Initialize/update CTO state and config for live contracts (deployer only)",
      "--- CTO (Community Takeover) GOVERNANCE ---",
      "initiateCTO - Start or join CTO proposal initiation (need 5% combined to activate)",
      "voteCTO - Vote on active CTO proposal with your token holdings (requires signature)",
      "executeCTO - Execute passed CTO proposal (anyone can call)",
      "getCTOStatus - View current CTO proposal status for a token",
      "--- CTO TELEGRAM COMMANDS ---",
      "cmd_cto - Check CTO status for a token by mint address (/cto <mint>)",
      "--- AUTOMATION (called by timer/system) ---",
      "runAutomation - Simple loop: claim fees, distribute, buyback, burn (60s)",
      "pruneInactiveTokens - Mark tokens with no fee activity for 7+ days as inactive (hourly)",
      "--- LIFECYCLE HOOKS ---",
      "onServerStart - Self-healing sweep for orphaned funds on server startup (internal)",
      "--- TELEGRAM BOT (cmd_* commands) ---",
      "cmd_start - Show bot info and available commands",
      "cmd_subscribe - Subscribe to broadcasts, optionally filter by token (admin only)",
      "cmd_unsubscribe - Unsubscribe from all or specific token (admin only)",
      "cmd_moonshot_subscribe - Subscribe to moonshot lottery broadcasts (admin only)",
      "cmd_moonshot_unsubscribe - Unsubscribe from moonshot broadcasts (admin only)",
      "cmd_governance_subscribe - Subscribe to CTO/governance broadcasts, optionally filter by token (admin only)",
      "cmd_governance_unsubscribe - Unsubscribe from governance broadcasts (admin only)",
      "cmd_filters - View current subscription filters",
      "cmd_status - View broadcast statistics",
      "toggleBroadcasts - Enable/disable broadcasts (deployer only)",
      "getTelegramStatus - View bot status and subscribed chats",
      "--- XFEED (Community X/Twitter Feed) ---",
      "nominateXAccount - Nominate an X/Twitter account for the community feed (requires 3 nominations to approve)",
      "getXFeed - Get aggregated tweets from all approved X accounts",
      "getXFeedAccounts - Get list of approved and pending X accounts",
      "getXFeedStats - Get XFeed statistics and settings",
      "refreshXFeed - Refresh tweets from approved accounts (rate limited)",
      "removeXAccount - Remove an X account from the feed (deployer only)",
      "updateXFeedSettings - Update XFeed settings (deployer only)",
      "cmd_xnominate - Nominate X account via Telegram (/xnominate @handle)",
      "cmd_xfeed - View recent tweets from community feed (/xfeed)",
      "cmd_xaccounts - List approved X accounts (/xaccounts)"
    ]
  },

  // Platform admin
  deployer: null,

  // Automation control (disabled by default, call restartAutomation to enable)
  automationEnabled: false,

  // Processing locks to prevent concurrent runs
  processingLocks: {
    fees: false,
    lottery: false,
    buyback: false
  },

  // Per-wallet locks to prevent concurrent sends from same wallet
  walletLocks: {},

  // Tracks blackbox keyId for each wallet
  // { walletAddress: keyId }
  walletBlackboxKeyId: {},

  // Tracks launched tokens by wallet (1 per wallet)
  // { walletAddress: tokenData }
  launchedTokens: {},

  // Tracks tokens by mint address for lookup
  // { mintAddress: walletAddress }
  tokensByMint: {},

  // Fee distribution configs per token
  // { mintAddress: { buybackBurn: %, creator: %, lottery: % } }
  feeDistribution: {},

  // Per-token cumulative stats (lifetime totals in lamports)
  // { mintAddress: { totalCreator, totalLottery, totalBuyback, totalFees } }
  tokenStats: {},

  // Lottery pools per token
  // { mintAddress: { pool: lamports, entries: [] } }
  lotteryPools: {},

  // Buyback pools per token
  // { mintAddress: lamports }
  buybackPools: {},

  // Platform stats
  stats: {
    totalTokensLaunched: 0,
    totalFeesDistributed: 0,
    totalBuybackBurned: 0,
    totalLotteryDistributed: 0
  },

  // Automation thresholds (in lamports)
  thresholds: {
    minClaimAmount: 10000000,      // 0.01 SOL - minimum to trigger auto-claim
    lotteryTrigger: 100000000,     // 0.1 SOL - run lottery when pool hits this
    buybackTrigger: 100000000      // 0.1 SOL - run buyback when pool hits this
  },

  // Pagination cursors for automation (round-robin processing)
  processingCursors: {
    fees: 0,      // Index for processAllTokens
    lottery: 0,   // Index for processLotteries
    buyback: 0    // Index for processBuybacks
  },

  // Track last processing time per token
  // { mintAddress: { lastClaim, lastLottery, lastBuyback } }
  lastProcessed: {},

  // Track per-token claim history
  // { mintAddress: [{ timestamp, amount, distribution }] }
  claimHistory: {},

  // Rate limiting for user functions
  // { walletAddress: timestamp }
  lastActionTime: {},

  // Lottery history per token
  // { mintAddress: [{ timestamp, winner, amount, proof }] }
  lotteryHistory: {},

  // Buyback history per token
  // { mintAddress: [{ timestamp, solSpent, tokensBurned }] }
  buybackHistory: {},

  // Round-robin cursor for fee processing (scales to thousands of tokens)
  feeProcessingCursor: 0,

  // Token activity status (for pruning inactive tokens)
  // { mintAddress: { status: 'active'|'inactive', lastFeeActivity: timestamp, inactiveReason: string } }
  tokenStatus: {},

  // Inactive tokens are skipped in regular processing
  // Set by hourly pruneInactiveTokens, cleared when token shows activity
  inactiveTokens: {},  // { mintAddress: true }

  // Av Points - Earned when creator's token generates fees
  // { walletAddress: { points: number, lastEarned: timestamp } }
  avPoints: {},

  // Av Points transfer enabled (deployer controls)
  pointTransfersEnabled: false,

  // CTO (Community Takeover) proposals - governance for fee distribution changes
  // { mintAddress: { proposalId, newDistribution, createdAt, expiresAt, votes, totalVotedSupply, status, totalSupply } }
  ctoProposals: {},

  // CTO configuration
  ctoConfig: {
    initiationPeriodMs: 3 * 24 * 60 * 60 * 1000,  // 3 days to gather 5% for initiation
    votingPeriodMs: 7 * 24 * 60 * 60 * 1000,      // 7 days to vote once initiated
    initiationThresholdPercent: 5,                 // 5% of supply to start proposal
    requiredSupplyPercent: 30,                     // 30% of supply must vote YES
    cooldownMs: 30 * 24 * 60 * 60 * 1000,         // 30 days cooldown after executed CTO
    failedCooldownMs: 7 * 24 * 60 * 60 * 1000     // 7 days cooldown after failed CTO (anti-spam)
  },

  // Creator fee recipient overrides (set by CTO)
  // { mintAddress: walletAddress }
  creatorFeeRecipients: {},

  // Pending creator fee transfers (failed transfers that need retry)
  // { mintAddress: { amount: lamports, recipient: walletAddress, failedAt: timestamp, attempts: number } }
  pendingCreatorTransfers: {},

  // Wallets that need funding to claim fees
  // { mintAddress: { wallet: address, balance: SOL, lastChecked: timestamp, symbol: string } }
  walletsNeedingFunding: {},

  // ============================================
  // TELEGRAM PUBLISHER BOT
  // ============================================

  // Telegram state (initialized by TelegramService.migrate)
  telegramBots: {},
  telegramChannels: {},

  // Broadcasts enabled (deployer can toggle)
  telegramBroadcastsEnabled: true,

  // Broadcast subscriptions with optional filters
  // { chatId: { all: true } } = all broadcasts
  // { chatId: { all: false, tokens: ["mint1"], symbols: ["SYM"] } } = filtered
  broadcastSubscriptions: {},

  // Moonshot (lottery) broadcast subscriptions - simple chatId set
  // { chatId: { subscribedAt: timestamp } }
  moonshotSubscriptions: {},

  // Governance (CTO) broadcast subscriptions
  // { chatId: { all: true, subscribedAt: timestamp } } = all governance events
  // { chatId: { all: false, tokens: ["mint1"], symbols: ["SYM"], subscribedAt: timestamp } } = filtered
  governanceSubscriptions: {},

  // Last fee time tracking for runAutomation
  lastFeeTime: {}
};

/**
 * onDeploy - Initialize the contract
 * @param {Object} inputs - Deployment inputs
 * @param {string} inputs.deployer - Wallet address that deployed
 * @returns {Object} Deployment result
 */
function onDeploy(inputs) {
  state.deployer = inputs.deployer;

  // Automation disabled by default - call restartAutomation to enable

  return {
    success: true,
    message: "Avina platform deployed. Call restartAutomation to enable automation.",
    deployer: state.deployer
  };
}

/**
 * Server startup hook - Self-healing for orphaned funds
 * Called automatically when server starts. Checks all launch wallets for
 * orphaned balances (from crashes mid-processing) and sweeps them into pools.
 *
 * @internal
 * @param {Object} inputs - Startup context
 * @param {number} inputs.timestamp - Server start time
 * @param {string} inputs.contractAddress - This contract's address
 * @param {string} inputs.reason - Why hook was called ('server_startup')
 * @returns {Object} Sweep results
 */
async function onServerStart(inputs) {
  const { timestamp, reason } = inputs;
  const RENT_RESERVE = 2000000;  // 0.002 SOL

  const allTokens = Object.entries(state.launchedTokens);
  if (allTokens.length === 0) {
    return {
      success: true,
      message: "No tokens to check",
      timestamp
    };
  }

  const orphanedFunds = [];
  let totalOrphanedLamports = 0;
  let walletsChecked = 0;
  let walletsSwept = 0;

  // Check each launch wallet for unexpected balances
  for (const [creatorWallet, tokenData] of allTokens) {
    const keyId = state.walletBlackboxKeyId[creatorWallet];
    if (!keyId) continue;

    try {
      const keypairData = blackbox.getKeyById(keyId);
      if (!keypairData?.publicKey) continue;

      walletsChecked++;

      // Check actual wallet balance (umi.getBalance returns SOL, not lamports)
      const walletBalanceSOL = await umi.getBalance(keypairData.publicKey) || 0;
      const distributableSOL = walletBalanceSOL - (RENT_RESERVE / 1e9);

      // If there's significant balance (> 0.001 SOL), it's potentially orphaned
      // Don't modify pools here - processAllTokens will pick up the balance naturally
      // since it uses actual wallet balance (self-healing)
      if (distributableSOL > 0.001) {  // > 0.001 SOL
        orphanedFunds.push({
          symbol: tokenData.symbol,
          mint: util.shortenAddress(tokenData.mint, 4, 4),
          amountSOL: distributableSOL.toFixed(4),
          wallet: util.shortenAddress(keypairData.publicKey, 4, 4)
        });

        totalOrphanedLamports += Math.floor(distributableSOL * 1e9);
        walletsSwept++;
      }

      // Yield to prevent blocking
      if (walletsChecked % 50 === 0) {
        await util.breathe();
      }
    } catch (err) {
      // Skip errors, don't block startup
      continue;
    }
  }

  // === XFeed: Retry pending verifications ===
  let xfeedRetried = 0;
  let xfeedApproved = 0;
  const xfeedResults = [];

  try {
    const nominations = await xfeed.getNominations();
    const stats = await xfeed.getStats();
    const requiredNominations = stats?.settings?.requiredNominations || 3;

    // Find nominations that reached threshold but failed verification
    const pendingVerification = nominations.filter(n => n.nominationCount >= requiredNominations);

    for (const pending of pendingVerification) {
      xfeedRetried++;
      try {
        // Try to verify and approve via a re-nomination (will detect threshold reached)
        const result = await xfeed.nominate(pending.handle, 'system:retry');

        if (result.status === 'approved') {
          xfeedApproved++;
          xfeedResults.push({ handle: pending.handle, status: 'approved' });
        } else {
          xfeedResults.push({ handle: pending.handle, status: result.status || 'pending' });
        }
      } catch (err) {
        xfeedResults.push({ handle: pending.handle, status: 'error', error: err.message });
      }

      // Yield between retries
      await util.breathe();
    }
  } catch (err) {
    // XFeed retry failed, don't block startup
    console.log('[Avina] XFeed retry failed:', err.message);
  }

  return {
    success: true,
    reason,
    timestamp,
    walletsChecked,
    walletsWithOrphanedFunds: walletsSwept,
    totalOrphanedSOL: (totalOrphanedLamports / 1e9).toFixed(4),
    orphanedFunds: orphanedFunds.length > 10 ? orphanedFunds.slice(0, 10) : orphanedFunds,
    xfeed: {
      retried: xfeedRetried,
      approved: xfeedApproved,
      results: xfeedResults
    },
    message: walletsSwept > 0
      ? `Found ${walletsSwept} wallets with orphaned funds (${(totalOrphanedLamports / 1e9).toFixed(4)} SOL). Will be distributed on next processAllTokens run.`
      : "No orphaned funds detected"
  };
}

/**
 * Get user profile - Read-only status check for existing users
 * Returns user's launch wallet, token info, and fee balance if they exist
 * Use launchToken to create a new account
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @returns {Object} User profile with token info and fee balance, or hasAccount: false
 */
async function getProfile(inputs) {
  const caller = inputs.from;  // Auto-injected by blockchain service

  // Check if user has an account
  if (!state.walletBlackboxKeyId[caller]) {
    return {
      success: true,
      hasAccount: false,
      wallet: caller,
      message: "No account found. Call launchToken to create one."
    };
  }

  // User exists - load their data
  const keyId = state.walletBlackboxKeyId[caller];
  const hasLaunchedToken = !!state.launchedTokens[caller];

  let feeBalance = null;
  let tokenInfo = null;

  if (hasLaunchedToken) {
    tokenInfo = state.launchedTokens[caller];

    // Check fee balance - both platforms now supported
    // Check both platform field AND letsBonkUrl (for tokens launched before platform field was added)
    const isBonkToken = tokenInfo.platform === 'bonk' || tokenInfo.letsBonkUrl;
    if (isBonkToken) {
      // LetsBonk - check Raydium LaunchLab fee balance
      try {
        const keyData = blackbox.getKeyById(keyId);
        const quotePair = tokenInfo.quotePair || 'SOL';
        const balance = await pumpFun.getRaydiumLaunchLabFeeBalance(keyData.publicKey, quotePair);
        feeBalance = {
          platform: 'bonk',
          quotePair: quotePair,
          balanceLamports: balance.balanceLamports,
          balanceSOL: balance.balanceSOL,
          note: "Fees from Raydium LaunchLab"
        };
      } catch (err) {
        feeBalance = { platform: 'bonk', error: "Could not fetch fee balance", message: err.message };
      }
    } else {
      try {
        const sdk = pumpFun.createSDK(keyId);
        const balance = await sdk.getCreatorVaultBalance();
        feeBalance = {
          platform: 'pump',
          balanceLamports: balance.balanceLamports,
          balanceSOL: balance.balanceSOL
        };
      } catch (err) {
        feeBalance = { error: "Could not fetch fee balance", message: err.message };
      }
    }
  }

  // Get the public key for display
  const keyData = blackbox.getKeyById(keyId);

  // Get Av Points (compact)
  const avp = state.avPoints[caller] || { points: 0, lastEarned: null };

  return {
    success: true,
    hasAccount: true,
    wallet: caller,
    launchWallet: keyData?.publicKey || "Unknown",
    hasLaunchedToken,
    tokenInfo: tokenInfo ? {
      name: tokenInfo.name,
      symbol: tokenInfo.symbol,
      mint: tokenInfo.mint,
      platform: tokenInfo.platform || 'pump',
      launchedAt: tokenInfo.launchedAt,
      feeDistribution: state.feeDistribution[tokenInfo.mint]
    } : null,
    feeBalance,
    avPoints: avp.points,
    message: hasLaunchedToken
      ? "You have launched a token."
      : "Account ready. You can launch one token."
  };
}

/**
 * Launch a new token on Pump.fun (Token2022)
 * - Creates account automatically if needed
 * - Returns funding tx if launch wallet needs SOL
 * - Limited to 1 token per wallet
 * - Requires signature verification for final launch
 * - Uses Token2022 (create_v2) with native metadata
 *
 * Flow:
 * 1. First call (no signature): Creates account if needed, checks balance
 *    - If needs funding: returns { needsFunding: true, transaction: ... }
 *    - If funded: returns { requiresSignature: true, message: ... }
 * 2. Second call (with signature): Launches the token
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} inputs.name - Token name
 * @param {string} inputs.symbol - Token symbol/ticker
 * @param {string} inputs.description - Token description
 * @param {string} [inputs.imageUrl] - Token image URL (https://) - provide this OR imageData
 * @param {string} [inputs.imageData] - Base64 encoded image (max 5MB) - provide this OR imageUrl
 * @param {string} [inputs.website] - Website URL (optional)
 * @param {string} [inputs.twitter] - Twitter/X URL (optional)
 * @param {string} [inputs.telegram] - Telegram URL (optional)
 * @param {number} inputs.buybackBurnPercent - % of fees for buyback & burn (10-100, minimum 10%)
 * @param {number} inputs.creatorPercent - % of fees for creator (0-90)
 * @param {number} inputs.lotteryPercent - % of fees for lottery (0-90)
 * @param {boolean} [inputs.privateMode] - Enable private launch (fund via Privacy Cash, no direct wallet link)
 * @param {string} [inputs.privateFeeRecipient] - Optional: redirect creator fees to this address instead of your wallet
 * @param {string} [inputs.platform='pump'] - Launch platform: 'pump' (Pump.fun) or 'bonk' (LetsBonk/Raydium)
 * @param {string} [inputs.quotePair='SOL'] - Quote pair for bonk launches: 'SOL' (default) or 'USD1'
 * @param {string} [inputs.message] - Challenge message (from previous call)
 * @param {string} [inputs.signature] - Wallet signature (omit until funded)
 * @returns {Object} Funding tx, signature challenge, or launch result
 */
async function launchToken(inputs) {
  const caller = inputs.from;  // Auto-injected by blockchain service
  const {
    name,
    symbol,
    description,
    imageUrl,
    imageData,
    website,
    twitter,
    telegram,
    buybackBurnPercent,
    creatorPercent,
    lotteryPercent,
    privateMode,
    privateFeeRecipient,
    platform = 'pump',  // 'pump' (Pump.fun) or 'bonk' (LetsBonk)
    quotePair = 'SOL',  // For bonk: 'SOL' or 'USD1'
    message,
    signature
  } = inputs;

  // Check if user already launched a token
  if (state.launchedTokens[caller]) {
    const existingToken = state.launchedTokens[caller];
    throw new Error(`You have already launched a token: ${existingToken.name} (${existingToken.symbol}). Limit is 1 token per wallet.`);
  }

  // Create account if doesn't exist
  let keyId = state.walletBlackboxKeyId[caller];
  let isNewAccount = false;
  let launchWallet;
  let cachedSDK = null;  // Cache SDK for new accounts to avoid recreating

  if (!keyId) {
    // New account - createQuickSDK returns the address directly
    const sdk = pumpFun.createQuickSDK();
    keyId = sdk.keyId;
    launchWallet = sdk.address;  // Public key returned directly from SDK
    state.walletBlackboxKeyId[caller] = keyId;
    isNewAccount = true;
    cachedSDK = sdk;  // Cache for later use
  } else {
    // Existing account - validate keypair exists in blackbox
    const keypairData = blackbox.getKeyById(keyId);
    if (!keypairData || !keypairData.publicKey) {
      // KeyId in state but keypair not in blackbox - reset and let them retry
      delete state.walletBlackboxKeyId[caller];
      throw new Error(`Launch wallet not found (keyId: ${keyId}). Please try again.`);
    }
    launchWallet = keypairData.publicKey;

    // Also verify we can create an SDK from this keyId (catches corrupted keys)
    try {
      cachedSDK = pumpFun.createSDK(keyId);
    } catch (sdkErr) {
      // SDK creation failed - keypair is corrupted or missing, reset and retry
      delete state.walletBlackboxKeyId[caller];
      throw new Error(`Launch wallet corrupted (keyId: ${keyId}). Please try again to create a new one.`);
    }
  }

  const REQUIRED_SOL = 0.035; // 0.035 SOL for launch fees
  // umi.getBalance returns SOL directly (not lamports)
  const currentBalanceSOL = await umi.getBalance(launchWallet) || 0;

  // If insufficient funds, return funding info
  if (currentBalanceSOL < REQUIRED_SOL) {
    const deficitSOL = REQUIRED_SOL - currentBalanceSOL;

    // Calculate amount to send via Privacy Cash, accounting for fees:
    // - 2x 0.006 SOL flat fees (deposit + withdraw) = 0.012 SOL
    // - 0.35% fee on withdraw
    // Formula: amountToSend = deficit / (1 - 0.0035) + 0.012
    const FLAT_FEES = 0.012;
    const WITHDRAW_FEE_RATE = 0.0035;
    const amountToSendViaPrivacyCash = Math.ceil(((deficitSOL / (1 - WITHDRAW_FEE_RATE)) + FLAT_FEES) * 10000) / 10000;

    // Private mode: Return wallet address only (user funds via Privacy Cash)
    if (privateMode) {
      return {
        success: true,
        isNewAccount,
        needsFunding: true,
        privateMode: true,
        launchWallet,
        currentBalance: currentBalanceSOL.toFixed(4),
        requiredBalance: REQUIRED_SOL.toFixed(4),
        amountNeeded: deficitSOL.toFixed(4),
        amountNeededLamports: Math.floor(deficitSOL * 1e9),
        amountToSendViaPrivacyCash: amountToSendViaPrivacyCash.toFixed(4),
        amountToSendViaPrivacyCashLamports: Math.ceil(amountToSendViaPrivacyCash * 1e9),
        message: isNewAccount
          ? `Account created! Fund via Privacy Cash withdrawal to: ${launchWallet}`
          : `Fund via Privacy Cash withdrawal to: ${launchWallet}`,
        instructions: [
          "1. Deposit SOL to Privacy Cash from your main wallet",
          `2. Send ${amountToSendViaPrivacyCash.toFixed(4)} SOL (includes fees)`,
          "3. Withdraw from Privacy Cash to the launch wallet above",
          "4. Call launchToken again once funds arrive"
        ]
      };
    }

    // Normal mode: Build funding transaction for user to sign directly
    const umiInstance = umi.createUmi();
    const userSigner = umi.createNoopSigner(caller);

    const builder = umi.transactionBuilder()
      .setFeePayer(userSigner)
      .add(umi.transferSol(umiInstance, {
        source: userSigner,
        destination: umi.publicKey(launchWallet),
        amount: umi.sol(deficitSOL)
      }));

    const fundingTransaction = await umi.buildPartialTransaction(umiInstance, builder);

    return {
      success: true,
      isNewAccount,
      needsFunding: true,
      privateMode: false,
      launchWallet,
      currentBalance: currentBalanceSOL.toFixed(4),
      requiredBalance: REQUIRED_SOL.toFixed(4),
      amountNeeded: deficitSOL.toFixed(4),
      amountNeededLamports: Math.floor(deficitSOL * 1e9),
      amountToSendViaPrivacyCash: amountToSendViaPrivacyCash.toFixed(4),
      amountToSendViaPrivacyCashLamports: Math.ceil(amountToSendViaPrivacyCash * 1e9),
      transaction: fundingTransaction,
      message: isNewAccount
        ? `Account created! Sign transaction to send ${deficitSOL.toFixed(4)} SOL to launch wallet`
        : `Sign transaction to send ${deficitSOL.toFixed(4)} SOL to launch wallet`
    };
  }

  // Wallet is funded - now check for signature
  if (!signature) {
    const timestamp = Date.now();
    const challengeMessage = `avina:launchToken:${caller}:${timestamp}`;

    return {
      success: true,
      isNewAccount,
      needsFunding: false,
      launchWallet,
      currentBalance: currentBalanceSOL.toFixed(4),
      requiresSignature: true,
      message: challengeMessage,
      expiresIn: "5 minutes",
      instruction: "Sign this message with your wallet to authorize the token launch"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  // Signature replay prevention
  if (!state.usedSignatures) state.usedSignatures = {};
  if (!state.usedSignatureOrder) state.usedSignatureOrder = [];

  if (state.usedSignatures[signature]) {
    throw new Error("Signature already used");
  }
  state.usedSignatures[signature] = { wallet: caller, timestamp: Date.now() };
  state.usedSignatureOrder.push(signature);

  // Keep only last 20 signatures to prevent memory bloat
  if (state.usedSignatureOrder.length > 20) {
    const oldest = state.usedSignatureOrder.shift();
    if (oldest) delete state.usedSignatures[oldest];
  }

  // Rate limit: 1 launch attempt per 5 seconds per wallet
  const RATE_LIMIT_MS = 5000;
  const now = Date.now();
  const lastAction = state.lastActionTime[caller] || 0;
  if (now - lastAction < RATE_LIMIT_MS) {
    throw new Error("Please wait before trying again");
  }
  state.lastActionTime[caller] = now;

  // Validate required fields
  if (!name || !symbol || !description) {
    throw new Error("Name, symbol, and description are required");
  }

  // Validate platform selection
  const validPlatforms = ['pump', 'bonk'];
  if (!validPlatforms.includes(platform)) {
    throw new Error(`Invalid platform: ${platform}. Use 'pump' (Pump.fun) or 'bonk' (LetsBonk)`);
  }

  // Validate quotePair for bonk platform
  if (platform === 'bonk') {
    const validPairs = ['SOL', 'USD1'];
    if (!validPairs.includes(quotePair)) {
      throw new Error(`Invalid quotePair: ${quotePair}. Use 'SOL' or 'USD1'`);
    }
  }

  // Handle image: either imageUrl OR imageData must be provided
  let finalImageUrl = imageUrl;

  if (imageData && !imageUrl) {
    // Upload base64 image to R2
    const upload = await r2.uploadImage(imageData, {
      folder: 'avina-tokens',
      maxSize: 5 * 1024 * 1024  // 5MB limit
    });

    if (!upload.success) {
      throw new Error(`Image upload failed: ${upload.error}`);
    }

    finalImageUrl = upload.url;
  }

  if (!finalImageUrl) {
    throw new Error("Either imageUrl or imageData must be provided");
  }

  if (!finalImageUrl.startsWith('http')) {
    throw new Error("Image URL must start with http:// or https://");
  }

  // Validate fee distribution
  const buyback = Number(buybackBurnPercent) || 0;
  const creator = Number(creatorPercent) || 0;
  const lottery = Number(lotteryPercent) || 0;

  if (buyback < 0 || creator < 0 || lottery < 0) {
    throw new Error("Fee percentages cannot be negative");
  }

  // Minimum 10% buyback/burn to guarantee deflationary tokenomics
  if (buyback < 10) {
    throw new Error("Buyback/burn must be at least 10% to ensure token burns occur");
  }

  const totalPercent = buyback + creator + lottery;
  if (totalPercent !== 100) {
    throw new Error(`Fee distribution must equal 100%. Currently: ${totalPercent}%`);
  }

  // Validate private fee recipient if provided
  if (privateFeeRecipient && !util.isValidSolanaAddress(privateFeeRecipient)) {
    throw new Error("Invalid Solana address for privateFeeRecipient");
  }

  // Use cached SDK (validated/created at start of function)
  const sdk = cachedSDK;

  // Launch token on selected platform
  // - Pump.fun: Token2022 (create_v2) with native metadata
  // - LetsBonk: SPL Token via Raydium LaunchLab
  const launchConfig = {
    name: name,
    symbol: symbol,
    description: description,
    imageUrl: finalImageUrl,
    website: website,
    twitter: twitter,
    telegram: telegram,
    vanity: "av",
    platform: platform,        // 'pump' or 'bonk'
    quotePair: quotePair       // 'SOL' or 'USD1' (for bonk)
  };

  const result = await sdk.launchToken(launchConfig);

  // Sweep excess SOL to platform fee wallet (keep 0.006 SOL for future fee claims)
  const RESERVE_FOR_CLAIMS = 0.006;  // SOL needed for fee claim transactions
  const PLATFORM_FEE_WALLET = "8jKKTLKu7LSyA2aQeqwok8UMPAux7XghvRWTy1SU6Tv";

  // Platform-specific launch costs (transaction + rent)
  const PUMP_LAUNCH_COST = 0.00729016;    // Pump.fun launch cost
  const BONK_LAUNCH_COST = 0.02454249;    // LetsBonk launch cost (Raydium LaunchLab)

  try {
    // Calculate expected remaining based on platform-specific cost
    // (Don't query balance - RPC might return stale pre-launch balance)
    const launchCost = platform === 'bonk' ? BONK_LAUNCH_COST : PUMP_LAUNCH_COST;
    const expectedRemaining = currentBalanceSOL - launchCost;
    const excessSOL = expectedRemaining - RESERVE_FOR_CLAIMS;

    if (excessSOL > 0.001) {  // Only sweep if there's meaningful excess
      const keypairData = blackbox.getKeyById(keyId);
      const umiInstance = umi.createUmi();
      const umiWithIdentity = umi.setKeypairIdentity(umiInstance, keypairData.secretKey);

      await umi.safeSend(umiWithIdentity, umi.transactionBuilder().add(umi.transferSol(umiWithIdentity, {
        source: umiWithIdentity.identity,
        destination: umi.publicKey(PLATFORM_FEE_WALLET),
        amount: umi.sol(excessSOL)
      })), umiWithIdentity.identity, { commitment: 'processed', skipPreflight: true }).catch(() => null);

      console.log(`[Avina] 💰 Swept ${excessSOL.toFixed(4)} SOL excess to platform fee wallet (${platform} launch, cost: ${launchCost} SOL)`);
    }
  } catch (sweepErr) {
    // Non-critical - don't fail the launch if sweep fails
    console.log(`[Avina] Sweep failed (non-critical): ${sweepErr.message}`);
  }

  // Store token data (platform-aware)
  const isBonkLaunch = result.platform === 'bonk';
  const tokenData = {
    mint: result.mint,
    name: name,
    symbol: symbol,
    description: description,
    imageUrl: finalImageUrl,
    website: website || null,
    twitter: twitter || null,
    telegram: telegram || null,
    metadataUri: result.metadataUri,
    signature: result.signature,
    explorerUrl: result.explorerUrl,
    // Platform-specific URLs
    pumpFunUrl: isBonkLaunch ? null : result.pumpFunUrl,
    letsBonkUrl: isBonkLaunch ? result.letsBonkUrl : null,
    raydiumUrl: isBonkLaunch ? result.raydiumUrl : null,
    launchedBy: caller,
    launchedAt: util.now(),
    keyId: keyId,
    platform: result.platform,
    isToken2022: result.isToken2022,  // Pump.fun: true, LetsBonk: false
    quotePair: isBonkLaunch ? result.quotePair : null,
    privateMode: !!privateMode
  };

  state.launchedTokens[caller] = tokenData;
  state.tokensByMint[result.mint] = caller;

  // Store fee distribution
  state.feeDistribution[result.mint] = {
    buybackBurn: buyback,
    creator: creator,
    lottery: lottery
  };

  // If custom fee recipient specified, redirect creator fees there
  if (privateFeeRecipient) {
    state.creatorFeeRecipients[result.mint] = privateFeeRecipient;
  }

  // Initialize lottery and buyback pools
  state.lotteryPools[result.mint] = {
    pool: 0,
    entries: []
  };
  state.buybackPools[result.mint] = 0;

  // Initialize per-token cumulative stats
  state.tokenStats[result.mint] = {
    totalFees: 0,        // Total fees collected (lamports)
    totalCreator: 0,     // Total sent to creator (lamports)
    totalLottery: 0,     // Total distributed via lottery (lamports)
    totalBuyback: 0,     // Total used for buyback/burn (lamports)
    claimCount: 0,       // Number of fee claims
    lotteryCount: 0,     // Number of lottery payouts
    buybackCount: 0      // Number of buyback executions
  };

  // Update stats
  state.stats.totalTokensLaunched++;

  // Broadcast to Telegram channels (non-blocking, don't fail launch if broadcast fails)
  // Fee percentages are public info - only the fee recipient wallet is private (not shown in broadcasts)
  broadcastLaunch({
    name,
    symbol,
    mint: result.mint,
    imageUrl: finalImageUrl,
    platform: result.platform,
    feeDistribution: { buybackBurn: buyback, creator, lottery }
  }).catch(err => console.log(`[Avina] Telegram broadcast failed (non-critical): ${err.message}`));

  // Build platform-specific response
  const platformName = isBonkLaunch ? 'LetsBonk' : 'Pump.fun';
  const platformNote = isBonkLaunch
    ? `launch via Raydium LaunchLab (${result.quotePair} pair). Fees distributed according to your settings.`
    : "launch using Token2022. Fees distributed according to your settings.";

  return {
    success: true,
    message: `Token launched successfully on ${platformName}!`,
    launchedToken: {
      mint: result.mint,
      name: name,
      symbol: symbol,
      imageUrl: finalImageUrl,
      platform: result.platform,
      isToken2022: result.isToken2022,
      // Platform-specific URLs
      ...(isBonkLaunch ? {
        letsBonkUrl: result.letsBonkUrl,
        raydiumUrl: result.raydiumUrl,
        quotePair: result.quotePair
      } : {
        pumpFunUrl: result.pumpFunUrl
      }),
      explorerUrl: result.explorerUrl
    },
    feeDistribution: {
      buybackBurn: `${buyback}%`,
      creator: `${creator}%`,
      lottery: `${lottery}%`,
      privateMode: !!privateMode
    },
    note: privateMode
      ? "PRIVATE LAUNCH - No on-chain link to your wallet."
      : platformNote
  };
}

/**
 * Check accumulated creator fees for your token
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @returns {Object} Fee balance info
 */
async function checkFees(inputs) {
  const caller = inputs.from;  // Auto-injected by blockchain service

  if (!state.launchedTokens[caller]) {
    throw new Error("You haven't launched a token yet");
  }

  const keyId = state.walletBlackboxKeyId[caller];
  const t = state.launchedTokens[caller];
  const d = state.feeDistribution[t.mint];

  // LetsBonk tokens use Raydium LaunchLab + CPMM for fees
  // Check both platform field AND letsBonkUrl (for tokens launched before platform field was added)
  const isBonkToken = t.platform === 'bonk' || t.letsBonkUrl;
  if (isBonkToken) {
    const keypairData = blackbox.getKeyById(keyId);
    const publicKey = keypairData?.publicKey;
    const quotePair = t.quotePair || 'SOL';

    // Check Raydium LaunchLab fee balance
    let feeBalance = { balanceLamports: '0', balanceSOL: 0 };
    try {
      feeBalance = await pumpFun.getRaydiumLaunchLabFeeBalance(publicKey, quotePair);
    } catch (e) {
      // Silently handle errors - fees may not be available yet
    }

    const total = parseInt(feeBalance.balanceLamports) || 0;

    return {
      success: true,
      symbol: t.symbol,
      platform: 'bonk',
      quotePair: quotePair,
      totalSOL: (total / 1e9).toFixed(4),
      note: "Fees from Raydium LaunchLab bonding curve. CPMM fees available after graduation.",
      split: {
        creator: ((total * d.creator / 100) / 1e9).toFixed(4),
        lottery: ((total * d.lottery / 100) / 1e9).toFixed(4),
        buyback: ((total * d.buybackBurn / 100) / 1e9).toFixed(4)
      },
      pools: {
        lotto: ((state.lotteryPools[t.mint]?.pool || 0) / 1e9).toFixed(4),
        buy: ((state.buybackPools[t.mint] || 0) / 1e9).toFixed(4)
      }
    };
  }

  // Pump.fun tokens - check creator vault
  const sdk = pumpFun.createSDK(keyId);
  const balance = await sdk.getCreatorVaultBalance();

  const total = parseInt(balance.balanceLamports) || 0;

  return {
    success: true,
    symbol: t.symbol,
    platform: 'pump',
    totalSOL: (total / 1e9).toFixed(4),
    split: {
      creator: ((total * d.creator / 100) / 1e9).toFixed(4),
      lottery: ((total * d.lottery / 100) / 1e9).toFixed(4),
      buyback: ((total * d.buybackBurn / 100) / 1e9).toFixed(4)
    },
    pools: {
      lotto: ((state.lotteryPools[t.mint]?.pool || 0) / 1e9).toFixed(4),
      buy: ((state.buybackPools[t.mint] || 0) / 1e9).toFixed(4)
    }
  };
}

/**
 * Get info about your launched token
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @returns {Object} Token info
 */
function getMyToken(inputs) {
  const caller = inputs.from;  // Auto-injected by blockchain service

  if (!state.launchedTokens[caller]) {
    return { success: true, hasToken: false };
  }

  const t = state.launchedTokens[caller];
  const d = state.feeDistribution[t.mint];

  return {
    success: true,
    hasToken: true,
    name: t.name,
    symbol: t.symbol,
    mint: t.mint,
    imageUrl: t.imageUrl,
    description: t.description,
    age: util.formatDuration(util.now() - t.launchedAt),
    dist: { c: d.creator, l: d.lottery, b: d.buybackBurn },
    pools: {
      lotto: ((state.lotteryPools[t.mint]?.pool || 0) / 1e9).toFixed(4),
      buy: ((state.buybackPools[t.mint] || 0) / 1e9).toFixed(4)
    },
    url: t.pumpFunUrl
  };
}

/**
 * Get token info by mint address
 *
 * @param {Object} inputs - Function inputs
 * @param {string} inputs.mintAddress - Token mint address
 * @returns {Object} Token info
 */
function getTokenByMint(inputs) {
  const { mintAddress } = inputs;

  const creatorWallet = state.tokensByMint[mintAddress];
  if (!creatorWallet) {
    return { success: false, error: "Not found" };
  }

  const t = state.launchedTokens[creatorWallet];
  const d = state.feeDistribution[mintAddress];

  return {
    success: true,
    name: t.name,
    symbol: t.symbol,
    imageUrl: t.imageUrl,
    description: t.description,
    creator: util.shortenAddress(t.launchedBy, 4, 4),
    age: util.formatDuration(util.now() - t.launchedAt),
    platform: t.platform || 'pump',  // 'pump' or 'bonk'
    dist: { c: d.creator, l: d.lottery, b: d.buybackBurn },
    pools: {
      lotto: ((state.lotteryPools[mintAddress]?.pool || 0) / 1e9).toFixed(4),
      buy: ((state.buybackPools[mintAddress] || 0) / 1e9).toFixed(4)
    },
    url: t.pumpFunUrl,
    privateMode: !!t.privateMode
  };
}

/**
 * Debug token registration - Check if token is properly set up for automation
 * @param {Object} inputs - { mintAddress }
 * @returns {Object} Registration status
 */
async function debugToken(inputs) {
  const { mintAddress } = inputs;

  const creatorWallet = state.tokensByMint[mintAddress];
  const tokenData = creatorWallet ? state.launchedTokens[creatorWallet] : null;
  const keyId = creatorWallet ? state.walletBlackboxKeyId[creatorWallet] : null;
  const isInactive = state.inactiveTokens?.[mintAddress];

  let walletBalance = null;
  let publicKey = null;
  if (keyId) {
    try {
      const keypairData = blackbox.getKeyById(keyId);
      publicKey = keypairData.publicKey;
      walletBalance = await umi.getBalance(publicKey);
    } catch (e) {
      walletBalance = `Error: ${e.message}`;
    }
  }

  return {
    success: true,
    mint: mintAddress,
    checks: {
      tokensByMint: !!creatorWallet,
      launchedTokens: !!tokenData,
      walletBlackboxKeyId: !!keyId,
      isInactive: !!isInactive,
      automationEnabled: state.automationEnabled
    },
    details: {
      creatorWallet: creatorWallet || 'NOT FOUND',
      symbol: tokenData?.symbol || 'N/A',
      platform: tokenData?.platform || 'pump',  // 'pump' or 'bonk'
      keyId: keyId ? `${keyId.slice(0, 8)}...` : 'NOT FOUND',
      publicKey: publicKey || 'N/A',
      walletBalance: walletBalance !== null ? `${walletBalance} SOL` : 'N/A'
    },
    // Both Pump.fun and LetsBonk tokens will process (Raydium fee collection now supported)
    willProcess: !!creatorWallet && !!tokenData && !!keyId && !isInactive && state.automationEnabled
  };
}

/**
 * Get platform statistics
 *
 * @param {Object} inputs - Function inputs
 * @returns {Object} Platform stats
 */
function getStats(_inputs) {
  const allTokens = Object.values(state.launchedTokens);
  const recentTokens = allTokens
    .sort((a, b) => b.launchedAt - a.launchedAt)
    .slice(0, 3);

  return {
    success: true,
    stats: {
      tokens: state.stats.totalTokensLaunched,
      feesSOL: (state.stats.totalFeesDistributed / 1e9).toFixed(4),
      creators: Object.keys(state.launchedTokens).length
    },
    recent: recentTokens.map(t => ({ n: t.name, s: t.symbol }))
  };
}

/**
 * Get launch wallet address for a user (to fund before launching)
 * Auto-creates a launch wallet if none exists
 * Requires signature verification to protect privacy
 *
 * Returns balance info and calculates exact amount needed via Privacy Cash,
 * accounting for fees (2x 0.006 SOL flat + 0.35% withdraw fee).
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} [inputs.message] - Challenge message (from step 1)
 * @param {string} [inputs.signature] - Wallet signature (omit on first call)
 * @returns {Object} Launch wallet info with balance or signature challenge
 */
async function getLaunchWallet(inputs) {
  const { message, signature } = inputs;
  const caller = inputs.from;  // Auto-injected by blockchain service

  // Step 1: No signature provided - return challenge
  if (!signature) {
    const timestamp = Date.now();
    const challengeMessage = `avina:getLaunchWallet:${timestamp}`;
    return {
      success: true,
      requiresSignature: true,
      message: challengeMessage,
      instructions: "Sign this message with your wallet, then call again with signature"
    };
  }

  // Step 2: Verify signature (5 min window)
  if (!message) {
    throw new Error("Message is required with signature");
  }
  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Invalid signature");
  }

  // Signature valid - get or create launch wallet
  let keyId = state.walletBlackboxKeyId[caller];
  let isNewAccount = false;
  let launchWallet;

  if (!keyId) {
    // New account - createQuickSDK returns the keyId and address directly
    const sdk = pumpFun.createQuickSDK();
    keyId = sdk.keyId;
    launchWallet = sdk.address;
    state.walletBlackboxKeyId[caller] = keyId;
    isNewAccount = true;
  } else {
    // Existing account - validate keypair exists in blackbox
    const keypairData = blackbox.getKeyById(keyId);
    if (!keypairData || !keypairData.publicKey) {
      // KeyId in state but keypair not in blackbox - reset and let them retry
      delete state.walletBlackboxKeyId[caller];
      throw new Error(`Launch wallet not found (keyId: ${keyId}). Please try again.`);
    }
    launchWallet = keypairData.publicKey;

    // Also verify we can create an SDK from this keyId (catches corrupted keys)
    try {
      pumpFun.createSDK(keyId);
    } catch (sdkErr) {
      // SDK creation failed - keypair is corrupted or missing, reset and retry
      delete state.walletBlackboxKeyId[caller];
      throw new Error(`Launch wallet corrupted (keyId: ${keyId}). Please try again to create a new one.`);
    }
  }

  // Get current balance of launch wallet
  const REQUIRED_SOL = 0.035;  // Minimum needed for launch
  const currentBalanceSOL = await umi.getBalance(launchWallet) || 0;
  const deficitSOL = Math.max(0, REQUIRED_SOL - currentBalanceSOL);

  // Calculate amount to send via Privacy Cash, accounting for fees:
  // - 2x 0.006 SOL flat fees (deposit + withdraw) = 0.012 SOL
  // - 0.35% fee on withdraw
  // Formula: amountToSend = deficit / (1 - 0.0035) + 0.012
  const FLAT_FEES = 0.012;       // 2 × 0.006 SOL
  const WITHDRAW_FEE_RATE = 0.0035;  // 0.35%

  let amountToSendViaPrivacyCash = 0;
  if (deficitSOL > 0) {
    amountToSendViaPrivacyCash = (deficitSOL / (1 - WITHDRAW_FEE_RATE)) + FLAT_FEES;
    // Round up to 4 decimal places to ensure enough arrives
    amountToSendViaPrivacyCash = Math.ceil(amountToSendViaPrivacyCash * 10000) / 10000;
  }

  const needsFunding = currentBalanceSOL < REQUIRED_SOL;

  return {
    success: true,
    launchWallet,
    isNewAccount,
    currentBalance: currentBalanceSOL.toFixed(4),
    requiredBalance: REQUIRED_SOL.toFixed(4),
    needsFunding,
    ...(needsFunding && {
      deficit: deficitSOL.toFixed(4),
      amountToSendViaPrivacyCash: amountToSendViaPrivacyCash.toFixed(4),
      amountToSendLamports: Math.ceil(amountToSendViaPrivacyCash * 1e9),
      feeBreakdown: {
        flatFees: FLAT_FEES.toFixed(4),
        withdrawFeePercent: "0.35%",
        note: "Send this amount to Privacy Cash, then withdraw to launch wallet"
      }
    }),
    instructions: needsFunding
      ? [
          `Current balance: ${currentBalanceSOL.toFixed(4)} SOL (need ${REQUIRED_SOL} SOL)`,
          `Send ${amountToSendViaPrivacyCash.toFixed(4)} SOL to Privacy Cash`,
          `Withdraw to launch wallet: ${launchWallet}`,
          "Then call launchToken with your token details"
        ]
      : [
          `Launch wallet is funded (${currentBalanceSOL.toFixed(4)} SOL)`,
          "Call launchToken with your token details to launch"
        ]
  };
}

/**
 * Transfer Av Points to another wallet
 * Requires signature verification. Must be enabled by deployer.
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} inputs.toWallet - Recipient wallet address
 * @param {number} inputs.amount - Number of points to transfer
 * @param {string} [inputs.message] - Challenge message (from step 1)
 * @param {string} [inputs.signature] - Wallet signature (omit on first call)
 * @returns {Object} Transfer result or signature challenge
 */
function transferAvPoints(inputs) {
  const { toWallet, amount, message, signature } = inputs;
  const caller = inputs.from;  // Auto-injected

  // Check if transfers are enabled
  if (!state.pointTransfersEnabled) {
    throw new Error("Av Points transfers are currently disabled");
  }

  // Validate inputs
  if (!toWallet || toWallet.length < 32) {
    throw new Error("Invalid recipient wallet address");
  }
  if (toWallet === caller) {
    throw new Error("Cannot transfer to yourself");
  }
  if (!amount || amount <= 0 || !Number.isInteger(amount)) {
    throw new Error("Amount must be a positive integer");
  }

  // Check sender has points entry and sufficient balance
  if (!state.avPoints[caller] || state.avPoints[caller].points < amount) {
    const currentPoints = state.avPoints[caller]?.points || 0;
    throw new Error(`Insufficient points. You have ${currentPoints}, trying to send ${amount}`);
  }

  // Rate limit: 1 transfer per 10 seconds per wallet
  const RATE_LIMIT_MS = 10000;
  const now = Date.now();
  const lastAction = state.lastActionTime[caller] || 0;
  if (now - lastAction < RATE_LIMIT_MS) {
    throw new Error("Please wait before transferring again");
  }

  // Step 1: No signature - generate and return challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:transferAvPoints:${caller}:${toWallet}:${amount}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Step 2: Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  // Signature replay prevention
  if (!state.usedSignatures) state.usedSignatures = {};
  if (!state.usedSignatureOrder) state.usedSignatureOrder = [];

  if (state.usedSignatures[signature]) {
    throw new Error("Signature already used");
  }
  state.usedSignatures[signature] = { wallet: caller, timestamp: Date.now() };
  state.usedSignatureOrder.push(signature);

  if (state.usedSignatureOrder.length > 20) {
    const oldest = state.usedSignatureOrder.shift();
    if (oldest) delete state.usedSignatures[oldest];
  }

  // Execute transfer
  state.avPoints[caller].points -= amount;

  if (!state.avPoints[toWallet]) {
    state.avPoints[toWallet] = { points: 0, lastEarned: null };
  }
  state.avPoints[toWallet].points += amount;

  // Update rate limit timestamp
  state.lastActionTime[caller] = Date.now();

  return {
    success: true,
    transferred: amount,
    to: util.shortenAddress(toWallet, 4, 4),
    newBalance: state.avPoints[caller].points
  };
}

/**
 * Transfer creator fee rights to another wallet
 * Allows the current fee recipient to voluntarily give up their creator fees
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} inputs.mint - Token mint address
 * @param {string} inputs.toWallet - Wallet to transfer fee rights to
 * @param {string} [inputs.message] - Challenge message
 * @param {string} [inputs.signature] - Wallet signature
 * @returns {Object} Result
 */
function transferCreatorFees(inputs) {
  const { mint, toWallet, message, signature } = inputs;
  const caller = inputs.from;  // Auto-injected

  // Validate mint
  if (!mint || typeof mint !== 'string') {
    throw new Error("mint is required");
  }

  // Check token exists
  const creatorWallet = state.tokensByMint?.[mint];
  if (!creatorWallet) {
    throw new Error("Token not found");
  }

  // Validate toWallet
  if (!toWallet || typeof toWallet !== 'string') {
    throw new Error("toWallet is required");
  }

  if (!util.isValidSolanaAddress(toWallet)) {
    throw new Error("Invalid destination wallet address");
  }

  // Get current fee recipient (original creator or CTO-overridden)
  const currentRecipient = state.creatorFeeRecipients?.[mint] || creatorWallet;

  // Only current recipient can transfer fees
  if (caller !== currentRecipient) {
    throw new Error("Only the current fee recipient can transfer fee rights");
  }

  // Can't transfer to self
  if (toWallet === caller) {
    throw new Error("Cannot transfer fee rights to yourself");
  }

  // No signature - generate and return challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:transferCreatorFees:${caller}:${mint}:${toWallet}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  // Signature replay prevention
  if (!state.usedSignatures) state.usedSignatures = {};
  if (!state.usedSignatureOrder) state.usedSignatureOrder = [];

  if (state.usedSignatures[signature]) {
    throw new Error("Signature already used");
  }
  state.usedSignatures[signature] = { wallet: caller, timestamp: Date.now() };
  state.usedSignatureOrder.push(signature);

  if (state.usedSignatureOrder.length > 20) {
    const oldest = state.usedSignatureOrder.shift();
    if (oldest) delete state.usedSignatures[oldest];
  }

  // Execute transfer - set new fee recipient
  state.creatorFeeRecipients[mint] = toWallet;

  return {
    success: true,
    mint: util.shortenAddress(mint, 4, 4),
    previousRecipient: util.shortenAddress(caller, 4, 4),
    newRecipient: util.shortenAddress(toWallet, 4, 4),
    message: "Creator fee rights transferred successfully"
  };
}

// ============================================
// ADMIN FUNCTIONS
// ============================================

/**
 * Initialize state fields for live contract migrations
 * Consolidates all lazy-init patterns into a single deployer-only call.
 * Safe to call multiple times (idempotent).
 *
 * IMPORTANT: Lazy-init should NEVER be placed in view/get functions.
 * View functions are classified as read-only by the function analyzer,
 * and adding state modifications breaks that contract.
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} [inputs.message] - Challenge message
 * @param {string} [inputs.signature] - Wallet signature
 * @returns {Object} Initialization result
 */
function lazyInit(inputs) {
  const { message, signature } = inputs;
  const caller = inputs.from;  // Auto-injected

  // Check deployer (fail fast)
  if (caller !== state.deployer) {
    throw new Error("Only deployer can run lazy init");
  }

  // No signature - generate and return challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:lazyInit:${caller}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  // Track what was initialized
  const initialized = [];

  // Av Points system
  if (state.avPoints == null) {
    state.avPoints = {};
    initialized.push('avPoints');
  }

  // Point transfers toggle
  if (state.pointTransfersEnabled == null) {
    state.pointTransfersEnabled = false;
    initialized.push('pointTransfersEnabled');
  }

  // CTO governance
  if (state.ctoProposals == null) {
    state.ctoProposals = {};
    initialized.push('ctoProposals');
  }

  if (state.ctoConfig == null) {
    state.ctoConfig = {
      initiationPeriodMs: 3 * 24 * 60 * 60 * 1000,
      votingPeriodMs: 7 * 24 * 60 * 60 * 1000,
      initiationThresholdPercent: 5,
      requiredSupplyPercent: 30,
      cooldownMs: 30 * 24 * 60 * 60 * 1000,
      failedCooldownMs: 7 * 24 * 60 * 60 * 1000
    };
    initialized.push('ctoConfig');
  }

  if (state.creatorFeeRecipients == null) {
    state.creatorFeeRecipients = {};
    initialized.push('creatorFeeRecipients');
  }

  if (state.ctoExecuteRateLimit == null) {
    state.ctoExecuteRateLimit = {};
    initialized.push('ctoExecuteRateLimit');
  }

  // Pending creator transfers (for retry system)
  if (state.pendingCreatorTransfers == null) {
    state.pendingCreatorTransfers = {};
    initialized.push('pendingCreatorTransfers');
  }

  // Used signatures (for replay prevention)
  if (state.usedSignatures == null) {
    state.usedSignatures = {};
    initialized.push('usedSignatures');
  }

  if (state.usedSignatureOrder == null) {
    state.usedSignatureOrder = [];
    initialized.push('usedSignatureOrder');
  }

  return {
    success: true,
    message: initialized.length > 0
      ? `Initialized ${initialized.length} state field(s)`
      : "All state fields already initialized",
    initialized,
    alreadyInitialized: initialized.length === 0
  };
}

/**
 * Toggle Av Points transfers - Admin only
 * Enable or disable the ability for users to transfer points
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {boolean} inputs.enabled - True to enable, false to disable
 * @param {string} [inputs.message] - Challenge message
 * @param {string} [inputs.signature] - Wallet signature
 * @returns {Object} Result
 */
function togglePointTransfers(inputs) {
  const { enabled, message, signature } = inputs;
  const caller = inputs.from;  // Auto-injected

  // Check admin first (fail fast)
  if (caller !== state.deployer) {
    throw new Error("Only deployer can toggle point transfers");
  }

  // Validate enabled parameter
  if (typeof enabled !== 'boolean') {
    throw new Error("enabled must be true or false");
  }

  // No signature - generate and return challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:togglePointTransfers:${caller}:${enabled}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  state.pointTransfersEnabled = enabled;

  return {
    success: true,
    pointTransfersEnabled: enabled,
    message: enabled ? "Av Points transfers are now enabled" : "Av Points transfers are now disabled"
  };
}

/**
 * Stop automation - Admin only
 * Disables all automatic processing (fees, lotteries, buybacks)
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} [inputs.message] - Challenge message
 * @param {string} [inputs.signature] - Wallet signature
 * @returns {Object} Result
 */
function stopAutomation(inputs) {
  const { message, signature } = inputs;
  const caller = inputs.from;  // Auto-injected by blockchain service

  // Check admin first (fail fast)
  if (caller !== state.deployer) {
    throw new Error("Only deployer can stop automation");
  }

  // No signature - generate and return challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:stopAutomation:${caller}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  state.automationEnabled = false;

  return {
    success: true,
    message: "Automation stopped",
    automationEnabled: false
  };
}

/**
 * Restart automation - Admin only
 * Re-enables automatic processing and restarts timers if needed
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} [inputs.message] - Challenge message
 * @param {string} [inputs.signature] - Wallet signature
 * @returns {Object} Result
 */
async function restartAutomation(inputs) {
  const { message, signature } = inputs;
  const caller = inputs.from;  // Auto-injected by blockchain service

  // Check admin first (fail fast)
  if (caller !== state.deployer) {
    throw new Error("Only deployer can restart automation");
  }

  // No signature - generate and return challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:restartAutomation:${caller}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  state.automationEnabled = true;

  // Clear incorrectly marked inactive tokens (those with no lastClaim)
  // These were marked inactive just because they hadn't been processed yet
  let reactivatedCount = 0;
  for (const mint of Object.keys(state.inactiveTokens || {})) {
    const lastClaim = state.lastProcessed?.[mint]?.lastClaim || 0;
    if (lastClaim === 0) {
      delete state.inactiveTokens[mint];
      delete state.tokenStatus?.[mint];
      reactivatedCount++;
    }
  }
  if (reactivatedCount > 0) {
    console.log(`[Avina] Reactivated ${reactivatedCount} tokens that were incorrectly marked inactive`);
  }

  // Clear old timers first (legacy 3-function system)
  await timer.clearInterval('avina-fees').catch(() => null);
  await timer.clearInterval('avina-lottery').catch(() => null);
  await timer.clearInterval('avina-buyback').catch(() => null);
  await timer.clearInterval('avina-automation').catch(() => null);
  await timer.clearInterval('avina-prune').catch(() => null);

  // Start automation (60s) and hourly prune
  await timer.setInterval('runAutomation', 60000, 'avina-automation', {}, true);
  await timer.setInterval('pruneInactiveTokens', 3600000, 'avina-prune', {}, true);

  return {
    success: true,
    message: reactivatedCount > 0
      ? `Automation restarted, ${reactivatedCount} tokens reactivated`
      : "Automation restarted (old timers cleared)",
    automationEnabled: true,
    reactivatedTokens: reactivatedCount,
    timers: ['avina-automation (60s)', 'avina-prune (1hr)']
  };
}

/**
 * Migrate CTO state for live contracts - Admin only
 * Initializes CTO-related state fields and allows config updates
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {number} [inputs.initiationPeriodDays] - Days to gather 5% (default: 3)
 * @param {number} [inputs.votingPeriodDays] - Days to vote (default: 7)
 * @param {number} [inputs.initiationThresholdPercent] - % needed to activate (default: 5)
 * @param {number} [inputs.requiredSupplyPercent] - % needed to pass (default: 30)
 * @param {number} [inputs.cooldownDays] - Days between CTOs (default: 30)
 * @param {number} [inputs.failedCooldownDays] - Days cooldown after failed CTO (default: 7)
 * @param {string} [inputs.message] - Challenge message
 * @param {string} [inputs.signature] - Wallet signature
 * @returns {Object} Migration result
 */
function ctoMigrate(inputs) {
  const {
    initiationPeriodDays,
    votingPeriodDays,
    initiationThresholdPercent,
    requiredSupplyPercent,
    cooldownDays,
    failedCooldownDays,
    message,
    signature
  } = inputs;
  const caller = inputs.from;  // Auto-injected

  // Check admin first (fail fast)
  if (caller !== state.deployer) {
    throw new Error("Only deployer can run CTO migration");
  }

  // No signature - generate and return challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:ctoMigrate:${caller}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  // Build config with defaults or custom values
  const DAY_MS = 24 * 60 * 60 * 1000;

  const newConfig = {
    initiationPeriodMs: (initiationPeriodDays || 3) * DAY_MS,
    votingPeriodMs: (votingPeriodDays || 7) * DAY_MS,
    initiationThresholdPercent: initiationThresholdPercent || 5,
    requiredSupplyPercent: requiredSupplyPercent || 30,
    cooldownMs: (cooldownDays || 30) * DAY_MS,
    failedCooldownMs: (failedCooldownDays || 7) * DAY_MS  // NEW: cooldown after failed proposals
  };

  // Validate config values
  if (newConfig.initiationThresholdPercent < 1 || newConfig.initiationThresholdPercent > 50) {
    throw new Error("initiationThresholdPercent must be 1-50");
  }
  if (newConfig.requiredSupplyPercent < 10 || newConfig.requiredSupplyPercent > 75) {
    throw new Error("requiredSupplyPercent must be 10-75");
  }

  const oldConfig = state.ctoConfig || null;
  state.ctoConfig = newConfig;

  return {
    success: true,
    message: "CTO state migrated successfully",
    oldConfig: oldConfig ? {
      initiationDays: oldConfig.initiationPeriodMs / DAY_MS,
      votingDays: oldConfig.votingPeriodMs / DAY_MS,
      initiationThreshold: oldConfig.initiationThresholdPercent + '%',
      requiredSupply: oldConfig.requiredSupplyPercent + '%',
      cooldownDays: oldConfig.cooldownMs / DAY_MS,
      failedCooldownDays: oldConfig.failedCooldownMs ? oldConfig.failedCooldownMs / DAY_MS : 'N/A'
    } : null,
    newConfig: {
      initiationDays: newConfig.initiationPeriodMs / DAY_MS,
      votingDays: newConfig.votingPeriodMs / DAY_MS,
      initiationThreshold: newConfig.initiationThresholdPercent + '%',
      requiredSupply: newConfig.requiredSupplyPercent + '%',
      cooldownDays: newConfig.cooldownMs / DAY_MS,
      failedCooldownDays: newConfig.failedCooldownMs / DAY_MS
    },
    existingProposals: Object.keys(state.ctoProposals).length,
    existingOverrides: Object.keys(state.creatorFeeRecipients).length
  };
}

// ============================================
// CTO (Community Takeover) GOVERNANCE
// ============================================

/**
 * Initiate or join a CTO (Community Takeover) proposal
 * Anyone holding tokens can initiate. Need 5% combined supply to activate voting.
 *
 * Phase 1 (Initiating): Gather 5% of supply within 3 days
 * Phase 2 (Active): 30% must vote YES within 7 days to pass
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} inputs.mintAddress - Token mint address
 * @param {number} inputs.newBuybackPercent - New buyback/burn % (10-100)
 * @param {number} inputs.newCreatorPercent - New creator % (0-90)
 * @param {number} inputs.newLotteryPercent - New lottery % (0-90)
 * @param {string} [inputs.newCreatorAddress] - New wallet to receive creator fees (optional)
 * @param {string} [inputs.message] - Challenge message
 * @param {string} [inputs.signature] - Wallet signature
 * @returns {Object} Initiation result
 */
async function initiateCTO(inputs) {
  const { mintAddress, newBuybackPercent, newCreatorPercent, newLotteryPercent, newCreatorAddress, message, signature } = inputs;
  const caller = inputs.from;  // Auto-injected

  // Validate token exists
  const creatorWallet = state.tokensByMint[mintAddress];
  if (!creatorWallet) {
    throw new Error("Token not found on this platform");
  }

  const tokenData = state.launchedTokens[creatorWallet];
  const existingProposal = state.ctoProposals[mintAddress];

  // Check if there's an active or initiating proposal
  if (existingProposal) {
    if (existingProposal.status === 'active') {
      throw new Error("CTO already in voting phase. Use voteCTO to vote.");
    }
    if (existingProposal.status === 'initiating') {
      // Check if initiation expired
      if (util.now() > existingProposal.initiationExpiresAt) {
        existingProposal.status = 'failed';
        existingProposal.failedReason = 'Initiation period expired';
        existingProposal.failedAt = util.now();
      } else {
        // Join existing initiation
        return await joinCTOInitiation(inputs, existingProposal, caller, mintAddress, tokenData);
      }
    }
  }

  // Check cooldown (executed = 30 days, failed = 7 days)
  if (existingProposal) {
    const now = util.now();

    // Executed proposals have longer cooldown (30 days default)
    if (existingProposal.executedAt) {
      const timeSince = now - existingProposal.executedAt;
      if (timeSince < state.ctoConfig.cooldownMs) {
        const remaining = Math.ceil((state.ctoConfig.cooldownMs - timeSince) / (24 * 3600000));
        throw new Error(`CTO cooldown active. Wait ${remaining} more days.`);
      }
    }

    // Failed proposals have shorter cooldown (7 days default) - anti-spam
    if (existingProposal.status === 'failed' && existingProposal.failedAt) {
      const failedCooldown = state.ctoConfig.failedCooldownMs || (7 * 24 * 60 * 60 * 1000);
      const timeSince = now - existingProposal.failedAt;
      if (timeSince < failedCooldown) {
        const remaining = Math.ceil((failedCooldown - timeSince) / (24 * 3600000));
        throw new Error(`CTO failed recently. Wait ${remaining} more day${remaining === 1 ? '' : 's'} before new proposal.`);
      }
    }
  }

  // Validate new distribution
  const buyback = Number(newBuybackPercent) || 0;
  const creator = Number(newCreatorPercent) || 0;
  const lottery = Number(newLotteryPercent) || 0;

  if (buyback < 10) {
    throw new Error("Buyback/burn must be at least 10%");
  }
  if (buyback < 0 || creator < 0 || lottery < 0) {
    throw new Error("Percentages cannot be negative");
  }
  if (buyback + creator + lottery !== 100) {
    throw new Error(`Distribution must equal 100%. Currently: ${buyback + creator + lottery}%`);
  }

  // Validate new creator address if provided
  if (newCreatorAddress && !util.isValidSolanaAddress(newCreatorAddress)) {
    throw new Error("Invalid Solana address for new creator");
  }

  // No signature - generate challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:initiateCTO:${caller}:${mintAddress}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  // Get caller's token balance
  let callerBalance = 0;
  try {
    callerBalance = await umi.getTokenBalance(caller, mintAddress);
  } catch (err) {
    throw new Error("Failed to check token balance");
  }

  if (callerBalance <= 0) {
    throw new Error("You must hold tokens to initiate a CTO");
  }

  // Get current token supply (accounts for burns)
  let totalSupply = 0;
  try {
    const supplyInfo = await umi.getTokenSupply(mintAddress);
    if (!supplyInfo || supplyInfo.supply === 0) {
      throw new Error("Cannot create proposal - token has no circulating supply");
    }
    totalSupply = supplyInfo.supply;
  } catch (err) {
    if (err.message.includes("no circulating supply")) throw err;
    throw new Error("Failed to get token supply. Try again later.");
  }

  // Get current creator fee recipient
  const currentCreatorRecipient = state.creatorFeeRecipients[mintAddress] || creatorWallet;

  // Calculate thresholds
  const initiationThreshold = Math.ceil(totalSupply * (state.ctoConfig.initiationThresholdPercent / 100));
  const votingThreshold = Math.ceil(totalSupply * (state.ctoConfig.requiredSupplyPercent / 100));

  const now = util.now();
  const proposalId = util.uuid(8);

  // Check if caller alone meets 5% threshold
  const meetsThreshold = callerBalance >= initiationThreshold;

  // Create proposal
  state.ctoProposals[mintAddress] = {
    proposalId,
    tokenSymbol: tokenData.symbol,
    currentDistribution: state.feeDistribution[mintAddress],
    newDistribution: {
      buybackBurn: buyback,
      creator: creator,
      lottery: lottery
    },
    currentCreatorRecipient: currentCreatorRecipient,
    newCreatorRecipient: newCreatorAddress || null,
    createdAt: now,

    // Initiation tracking
    initiators: { [caller]: { amount: callerBalance, timestamp: now } },
    totalInitiatorSupply: callerBalance,
    initiationThreshold: initiationThreshold,
    initiationExpiresAt: now + state.ctoConfig.initiationPeriodMs,

    // Voting (set when activated)
    votes: {},
    totalVotedSupply: 0,
    totalSupply: totalSupply,
    requiredVotes: votingThreshold,
    expiresAt: null,  // Set when activated

    status: meetsThreshold ? 'active' : 'initiating'
  };

  // If threshold met, activate voting immediately
  if (meetsThreshold) {
    state.ctoProposals[mintAddress].expiresAt = now + state.ctoConfig.votingPeriodMs;
    state.ctoProposals[mintAddress].activatedAt = now;
  }

  const percentInitiated = (callerBalance / totalSupply) * 100;

  const response = {
    success: true,
    proposalId,
    token: tokenData.symbol,
    status: meetsThreshold ? 'active' : 'initiating',
    yourWeight: formatPercent(percentInitiated),
    totalInitiated: percentInitiated.toFixed(2) + '%',
    requiredToActivate: state.ctoConfig.initiationThresholdPercent + '%',
    thresholdMet: meetsThreshold,
    newDistribution: { b: buyback, c: creator, l: lottery }
  };

  if (meetsThreshold) {
    response.message = "Threshold met! CTO is now active for voting.";
    response.votingEnds = new Date(state.ctoProposals[mintAddress].expiresAt).toISOString();
  } else {
    response.message = "CTO initiated. Need more supporters to reach 5% threshold.";
    response.initiationEnds = new Date(state.ctoProposals[mintAddress].initiationExpiresAt).toISOString();
  }

  if (newCreatorAddress) {
    response.newCreatorAddress = util.shortenAddress(newCreatorAddress, 4, 4);
  }

  return response;
}

/**
 * Internal helper - Join an existing CTO initiation
 *
 * @internal
 */
async function joinCTOInitiation(inputs, proposal, caller, mintAddress, tokenData) {
  const { message, signature } = inputs;

  // Check if already initiated
  if (proposal.initiators[caller]) {
    throw new Error("You have already joined this CTO initiation");
  }

  // No signature - generate challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:joinCTO:${caller}:${mintAddress}:${proposal.proposalId}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  // Get caller's token balance
  let callerBalance = 0;
  try {
    callerBalance = await umi.getTokenBalance(caller, mintAddress);
  } catch (err) {
    throw new Error("Failed to check token balance");
  }

  if (callerBalance <= 0) {
    throw new Error("You must hold tokens to join CTO initiation");
  }

  // Add to initiators
  proposal.initiators[caller] = { amount: callerBalance, timestamp: util.now() };
  proposal.totalInitiatorSupply += callerBalance;

  // Check if threshold now met
  const thresholdMet = proposal.totalInitiatorSupply >= proposal.initiationThreshold;

  if (thresholdMet) {
    proposal.status = 'active';
    proposal.activatedAt = util.now();
    proposal.expiresAt = util.now() + state.ctoConfig.votingPeriodMs;
  }

  const percentInitiated = (proposal.totalInitiatorSupply / proposal.totalSupply) * 100;

  const response = {
    success: true,
    proposalId: proposal.proposalId,
    token: tokenData.symbol,
    status: proposal.status,
    yourWeight: formatPercent((callerBalance / proposal.totalSupply) * 100),
    totalInitiated: formatPercent(percentInitiated),
    requiredToActivate: state.ctoConfig.initiationThresholdPercent + '%',
    initiatorCount: Object.keys(proposal.initiators).length,
    thresholdMet
  };

  if (thresholdMet) {
    response.message = "Threshold met! CTO is now active for voting.";
    response.votingEnds = new Date(proposal.expiresAt).toISOString();
  } else {
    response.message = "Joined CTO initiation. Need more supporters.";
    response.initiationEnds = new Date(proposal.initiationExpiresAt).toISOString();
  }

  // Broadcast join event (non-blocking)
  broadcastCTOJoin({
    symbol: tokenData.symbol,
    mint: mintAddress,
    joiner: caller,
    weight: formatPercent((callerBalance / proposal.totalSupply) * 100),
    percentInitiated: percentInitiated.toFixed(2),
    required: state.ctoConfig.initiationThresholdPercent,
    initiatorCount: Object.keys(proposal.initiators).length,
    thresholdMet
  }).catch(err => console.log(`[Avina] CTO join broadcast failed: ${err.message}`));

  return response;
}

/**
 * Vote on a CTO proposal with your token holdings
 * Your vote weight equals your token balance at time of voting
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} inputs.mintAddress - Token mint address
 * @param {string} [inputs.message] - Challenge message
 * @param {string} [inputs.signature] - Wallet signature
 * @returns {Object} Vote result
 */
async function voteCTO(inputs) {
  const { mintAddress, message, signature } = inputs;
  const caller = inputs.from;  // Auto-injected

  // Check proposal exists and is active
  const proposal = state.ctoProposals?.[mintAddress];
  if (!proposal) {
    throw new Error("No CTO proposal found for this token");
  }
  if (proposal.status !== 'active') {
    throw new Error(`Proposal is ${proposal.status}, not accepting votes`);
  }
  if (util.now() > proposal.expiresAt) {
    // Mark as failed if expired
    proposal.status = 'failed';
    proposal.failedReason = 'Voting period expired';
    proposal.failedAt = util.now();
    throw new Error("Voting period has expired");
  }

  // Check not already voted
  if (proposal.votes[caller]) {
    throw new Error("You have already voted on this proposal");
  }

  // No signature - generate challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:voteCTO:${caller}:${mintAddress}:${proposal.proposalId}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  // Get voter's token balance
  let voterBalance = 0;
  try {
    voterBalance = await umi.getTokenBalance(caller, mintAddress);
  } catch (err) {
    throw new Error("Failed to check token balance");
  }

  if (voterBalance <= 0) {
    throw new Error("You must hold tokens to vote");
  }

  // Record vote
  proposal.votes[caller] = {
    amount: voterBalance,
    timestamp: util.now()
  };
  proposal.totalVotedSupply += voterBalance;

  // Check if threshold reached
  const percentVoted = (proposal.totalVotedSupply / proposal.totalSupply) * 100;
  const thresholdReached = proposal.totalVotedSupply >= proposal.requiredVotes;

  if (thresholdReached) {
    proposal.status = 'passed';
    proposal.passedAt = util.now();
  }

  // Get token symbol for broadcasts
  const creatorWallet = state.tokensByMint[mintAddress];
  const tokenData = state.launchedTokens[creatorWallet];
  const symbol = tokenData?.symbol || 'UNKNOWN';

  // Broadcast vote event (non-blocking)
  broadcastCTOVote({
    symbol,
    mint: mintAddress,
    voter: caller,
    voteWeight: formatPercent((voterBalance / proposal.totalSupply) * 100).replace('%', ''),
    percentVoted: percentVoted.toFixed(2),
    required: state.ctoConfig.requiredSupplyPercent,
    totalVoters: Object.keys(proposal.votes).length
  }).catch(err => console.log(`[Avina] CTO vote broadcast failed: ${err.message}`));

  // Broadcast if threshold reached (CTO passed)
  if (thresholdReached) {
    broadcastCTOPassed({
      symbol,
      mint: mintAddress,
      percentVoted: percentVoted.toFixed(2),
      totalVoters: Object.keys(proposal.votes).length,
      newDistribution: proposal.newDistribution,
      newCreatorAddress: proposal.newCreatorRecipient
    }).catch(err => console.log(`[Avina] CTO passed broadcast failed: ${err.message}`));
  }

  return {
    success: true,
    voted: voterBalance,
    totalVoted: proposal.totalVotedSupply,
    percentVoted: percentVoted.toFixed(2) + '%',
    required: state.ctoConfig.requiredSupplyPercent + '%',
    thresholdReached,
    status: proposal.status
  };
}

/**
 * Execute a passed CTO proposal - applies new fee distribution and/or creator address
 * Anyone can call this once the proposal has passed (24hr rate limit per caller)
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {string} inputs.mintAddress - Token mint address
 * @returns {Object} Execution result
 */
function executeCTO(inputs) {
  const { mintAddress } = inputs;
  const caller = inputs.from;  // Auto-injected

  // Rate limit: 24 hours per caller
  const RATE_LIMIT_MS = 24 * 60 * 60 * 1000;
  const now = util.now();
  const lastAttempt = state.ctoExecuteRateLimit?.[caller] || 0;
  if (now - lastAttempt < RATE_LIMIT_MS) {
    const hoursRemaining = Math.ceil((RATE_LIMIT_MS - (now - lastAttempt)) / (60 * 60 * 1000));
    throw new Error(`Rate limited. Try again in ${hoursRemaining} hour${hoursRemaining === 1 ? '' : 's'}.`);
  }

  const proposal = state.ctoProposals?.[mintAddress];
  if (!proposal) {
    throw new Error("No CTO proposal found for this token");
  }

  if (proposal.status === 'executed') {
    throw new Error("Proposal already executed");
  }

  if (proposal.status !== 'passed') {
    // Check if expired
    if (proposal.status === 'active' && util.now() > proposal.expiresAt) {
      proposal.status = 'failed';
      proposal.failedReason = 'Voting period expired';
      proposal.failedAt = util.now();
    }
    throw new Error(`Cannot execute - proposal status is: ${proposal.status}`);
  }

  // Apply new fee distribution
  const oldDist = state.feeDistribution[mintAddress];
  state.feeDistribution[mintAddress] = {
    buybackBurn: proposal.newDistribution.buybackBurn,
    creator: proposal.newDistribution.creator,
    lottery: proposal.newDistribution.lottery
  };

  // Apply new creator address if proposed
  let creatorAddressChanged = false;
  let oldCreatorAddress = null;
  if (proposal.newCreatorRecipient) {
    oldCreatorAddress = proposal.currentCreatorRecipient;
    state.creatorFeeRecipients[mintAddress] = proposal.newCreatorRecipient;
    creatorAddressChanged = true;
  }

  // Mark as executed
  proposal.status = 'executed';
  proposal.executedAt = util.now();
  proposal.executedBy = caller;

  // Update rate limit for caller
  if (state.ctoExecuteRateLimit) {
    state.ctoExecuteRateLimit[caller] = util.now();
  }

  const response = {
    success: true,
    message: creatorAddressChanged
      ? "CTO executed! Fee distribution and creator address updated."
      : "CTO executed! Fee distribution updated.",
    token: proposal.tokenSymbol,
    oldDistribution: { b: oldDist.buybackBurn, c: oldDist.creator, l: oldDist.lottery },
    newDistribution: {
      b: proposal.newDistribution.buybackBurn,
      c: proposal.newDistribution.creator,
      l: proposal.newDistribution.lottery
    },
    totalVoters: Object.keys(proposal.votes).length,
    totalVotedSupply: proposal.totalVotedSupply
  };

  if (creatorAddressChanged) {
    response.oldCreatorAddress = util.shortenAddress(oldCreatorAddress, 4, 4);
    response.newCreatorAddress = util.shortenAddress(proposal.newCreatorRecipient, 4, 4);
  }

  // Broadcast CTO executed event (non-blocking)
  broadcastCTOExecuted({
    symbol: proposal.tokenSymbol,
    mint: mintAddress,
    oldDistribution: oldDist,
    newDistribution: proposal.newDistribution,
    newCreatorAddress: creatorAddressChanged ? proposal.newCreatorRecipient : null,
    executedBy: caller
  }).catch(err => console.log(`[Avina] CTO executed broadcast failed: ${err.message}`));

  return response;
}

/**
 * Get CTO proposal status for a token
 *
 * @param {Object} inputs - Function inputs
 * @param {string} inputs.mintAddress - Token mint address
 * @returns {Object} Proposal status
 */
function getCTOStatus(inputs) {
  const { mintAddress } = inputs;

  const proposal = state.ctoProposals?.[mintAddress];
  if (!proposal) {
    return {
      success: true,
      hasProposal: false,
      message: "No CTO proposal for this token"
    };
  }

  // Determine effective status (check expiration without modifying state)
  let effectiveStatus = proposal.status;
  let effectiveFailedReason = proposal.failedReason || null;

  if (proposal.status === 'initiating' && util.now() > proposal.initiationExpiresAt) {
    effectiveStatus = 'failed';
    effectiveFailedReason = 'Initiation period expired';
  }

  if (proposal.status === 'active' && proposal.expiresAt && util.now() > proposal.expiresAt) {
    effectiveStatus = 'failed';
    effectiveFailedReason = 'Voting period expired';
  }

  const response = {
    success: true,
    hasProposal: true,
    proposalId: proposal.proposalId,
    token: proposal.tokenSymbol,
    status: effectiveStatus,
    currentDist: {
      b: proposal.currentDistribution.buybackBurn,
      c: proposal.currentDistribution.creator,
      l: proposal.currentDistribution.lottery
    },
    proposedDist: {
      b: proposal.newDistribution.buybackBurn,
      c: proposal.newDistribution.creator,
      l: proposal.newDistribution.lottery
    }
  };

  // Show initiation info if in initiating phase (and not expired)
  if (effectiveStatus === 'initiating') {
    const percentInitiated = (proposal.totalInitiatorSupply / proposal.totalSupply) * 100;
    response.initiation = {
      initiatorCount: Object.keys(proposal.initiators).length,
      percentInitiated: percentInitiated.toFixed(2) + '%',
      requiredToActivate: state.ctoConfig.initiationThresholdPercent + '%',
      timeRemaining: util.formatDuration(proposal.initiationExpiresAt - util.now())
    };
  }

  // Show voting info if active or completed
  if (effectiveStatus === 'active' || effectiveStatus === 'passed' || effectiveStatus === 'executed') {
    const percentVoted = (proposal.totalVotedSupply / proposal.totalSupply) * 100;
    response.voting = {
      totalVoters: Object.keys(proposal.votes).length,
      percentVoted: percentVoted.toFixed(2) + '%',
      required: state.ctoConfig.requiredSupplyPercent + '%',
      timeRemaining: effectiveStatus === 'active' && proposal.expiresAt
        ? util.formatDuration(proposal.expiresAt - util.now())
        : null
    };
  }

  // Show failed reason if applicable
  if (effectiveStatus === 'failed' && effectiveFailedReason) {
    response.failedReason = effectiveFailedReason;
  }

  // Include creator address change if proposed
  if (proposal.newCreatorRecipient) {
    response.creatorChange = {
      current: util.shortenAddress(proposal.currentCreatorRecipient, 4, 4),
      proposed: util.shortenAddress(proposal.newCreatorRecipient, 4, 4)
    };
  }

  return response;
}

// ============================================
// AUTOMATION FUNCTIONS (Called by timer/system)
// ============================================

/**
 * Process all tokens - Auto-claim fees and distribute
 * Called automatically by timer. Processes ALL launched tokens.
 *
 * @internal
 * @parallel
 * @param {Object} inputs - Function inputs
 * @returns {Object} Processing results
 */
async function processAllTokens(_inputs) {
  // Check if automation is enabled
  if (!state.automationEnabled) {
    return { success: true, skipped: true, reason: "Automation disabled" };
  }

  // Check processing lock to prevent concurrent runs
  if (state.processingLocks.fees) {
    return { success: true, skipped: true, reason: "Already processing fees" };
  }

  // Acquire lock
  state.processingLocks.fees = true;

  const results = [];
  const errors = [];
  const pendingRetryResults = [];
  const BATCH_SIZE = 5;

  try {
    // CLEANUP: Remove stale rate limit entries (older than 1 hour)
    const cleanupThreshold = util.now() - 3600000;
    for (const wallet in state.lastActionTime) {
      if (state.lastActionTime[wallet] < cleanupThreshold) {
        delete state.lastActionTime[wallet];
      }
    }
    // Also clean up CTO execute rate limits (older than 25 hours to be safe)
    if (state.ctoExecuteRateLimit) {
      const ctoCleanupThreshold = util.now() - (25 * 3600000);
      for (const wallet in state.ctoExecuteRateLimit) {
        if (state.ctoExecuteRateLimit[wallet] < ctoCleanupThreshold) {
          delete state.ctoExecuteRateLimit[wallet];
        }
      }
    }

    // RETRY PENDING CREATOR TRANSFERS first (before processing new claims)
    const pendingMints = Object.keys(state.pendingCreatorTransfers || {});
    for (const mint of pendingMints) {
      const pending = state.pendingCreatorTransfers[mint];
      if (!pending) continue;

      // Get the token's keyId
      const creatorWallet = state.tokensByMint[mint];
      if (!creatorWallet) {
        // Token no longer exists, remove pending
        delete state.pendingCreatorTransfers[mint];
        continue;
      }

      // Check wallet lock
      if (state.walletLocks[creatorWallet]) continue;

      const keyId = state.walletBlackboxKeyId[creatorWallet];
      if (!keyId) continue;

      // Acquire wallet lock
      state.walletLocks[creatorWallet] = true;

      try {
        const keypairData = blackbox.getKeyById(keyId);
        const privateKey = keypairData.secretKey || keypairData.privateKey;

        const umiInstance = umi.createUmi();
        const umiWithIdentity = umi.setKeypairIdentity(umiInstance, privateKey);

        const transferBuilder = umi.transactionBuilder()
          .add(umi.transferSol(umiWithIdentity, {
            source: umiWithIdentity.identity,
            destination: umi.publicKey(pending.recipient),
            amount: umi.sol(pending.amount / 1e9)
          }));

        const transferResult = await umi.safeSend(
          umiWithIdentity,
          transferBuilder,
          umiWithIdentity.identity,
          { commitment: 'processed', skipPreflight: true, maxAttempts: 3, confirmTimeoutMs: 30000 }
        );

        // SUCCESS - Remove from pending
        delete state.pendingCreatorTransfers[mint];
        pendingRetryResults.push({
          mint,
          status: 'retry_success',
          amount: pending.amount,
          signature: transferResult.signature
        });

      } catch (err) {
        // Still failing - increment attempts
        pending.attempts = (pending.attempts || 1) + 1;
        pending.lastAttempt = util.now();

        // Give up after 10 attempts (will be processed if fee activity resumes)
        if (pending.attempts >= 10) {
          delete state.pendingCreatorTransfers[mint];
          pendingRetryResults.push({
            mint,
            status: 'retry_abandoned',
            amount: pending.amount,
            reason: 'Max attempts reached'
          });
        }
      } finally {
        state.walletLocks[creatorWallet] = false;
      }
    }

    // Get all launched tokens
    const allTokens = Object.entries(state.launchedTokens);

    if (allTokens.length === 0) {
      return {
        success: true,
        tokensProcessed: 0,
        pendingRetries: pendingRetryResults.length,
        results: [],
        timestamp: util.now()
      };
    }

    // Filter out inactive tokens (marked by hourly prune task)
    // Now includes both Pump.fun and LetsBonk tokens (Raydium fee collection supported)
    const activeTokens = allTokens.filter(([_, tokenData]) =>
      !state.inactiveTokens[tokenData.mint]
    );
    const skippedInactive = allTokens.length - activeTokens.length;

    // PAGINATION: Process only MAX_TOKENS_PER_RUN tokens per tick (round-robin)
    const MAX_TOKENS_PER_RUN = 5; // Process 5 tokens max per timer tick

    // Initialize cursor if missing (live contract migration)
    if (state.processingCursors == null) {
      state.processingCursors = { fees: 0, lottery: 0, buyback: 0 };
    }

    // Get current cursor position, wrap around if needed
    let cursor = state.processingCursors.fees % Math.max(1, activeTokens.length);

    // Slice tokens starting from cursor
    const paginatedTokens = activeTokens.slice(cursor, cursor + MAX_TOKENS_PER_RUN);

    // If we got fewer than MAX, wrap around to get more from the start
    const remaining = MAX_TOKENS_PER_RUN - paginatedTokens.length;
    if (remaining > 0 && cursor > 0) {
      paginatedTokens.push(...activeTokens.slice(0, Math.min(remaining, cursor)));
    }

    // Update cursor for next run
    state.processingCursors.fees = (cursor + paginatedTokens.length) % Math.max(1, activeTokens.length);

    // Separate Pump.fun and LetsBonk tokens for platform-specific balance checks
    // Check both platform field AND letsBonkUrl (for tokens launched before platform field was added)
    const isBonkToken = (td) => td.platform === 'bonk' || td.letsBonkUrl;
    const pumpTokens = paginatedTokens.filter(([_, td]) => !isBonkToken(td));
    const bonkTokens = paginatedTokens.filter(([_, td]) => isBonkToken(td));

    // Build list of public keys for Pump.fun tokens only
    const tokenKeyMap = new Map(); // publicKey -> [creatorWallet, tokenData]
    for (const [creatorWallet, tokenData] of pumpTokens) {
      const keyId = state.walletBlackboxKeyId[creatorWallet];
      const keypairData = blackbox.getKeyById(keyId);
      if (keypairData?.publicKey) {
        tokenKeyMap.set(keypairData.publicKey, [creatorWallet, tokenData, keyId]);
      }
    }
    const publicKeys = Array.from(tokenKeyMap.keys());

    // Check Pump.fun balances (bulk)
    const balanceMap = publicKeys.length > 0
      ? await pumpFun.bulkGetCreatorVaultBalances(publicKeys, 10)
      : new Map();

    // Check Raydium balances for LetsBonk tokens (individual checks)
    const bonkBalances = new Map(); // mint -> lamports
    for (const [creatorWallet, tokenData] of bonkTokens) {
      try {
        const keyId = state.walletBlackboxKeyId[creatorWallet];
        const keypairData = blackbox.getKeyById(keyId);
        if (keypairData?.publicKey) {
          const quotePair = tokenData.quotePair || 'SOL';
          const balance = await pumpFun.getRaydiumLaunchLabFeeBalance(keypairData.publicKey, quotePair);
          bonkBalances.set(tokenData.mint, balance?.balanceLamports || 0);
        }
      } catch (e) {
        bonkBalances.set(tokenData.mint, 0);
      }
    }

    // Filter Pump.fun tokens above threshold
    const pumpTokensToProcess = pumpTokens.filter(([creatorWallet]) => {
      const keyId = state.walletBlackboxKeyId[creatorWallet];
      const keypairData = blackbox.getKeyById(keyId);
      const balance = balanceMap.get(keypairData?.publicKey);
      const totalLamports = parseInt(balance?.balanceLamports) || 0;
      return totalLamports >= state.thresholds.minClaimAmount;
    }).map(([creatorWallet, tokenData]) => {
      const keyId = state.walletBlackboxKeyId[creatorWallet];
      const keypairData = blackbox.getKeyById(keyId);
      const balance = balanceMap.get(keypairData?.publicKey);
      return {
        creatorWallet,
        tokenData,
        keyId,
        publicKey: keypairData?.publicKey,
        totalLamports: parseInt(balance?.balanceLamports) || 0
      };
    });

    // Filter LetsBonk tokens above threshold
    const bonkTokensToProcess = bonkTokens.filter(([_, tokenData]) => {
      const totalLamports = bonkBalances.get(tokenData.mint) || 0;
      return totalLamports >= state.thresholds.minClaimAmount;
    }).map(([creatorWallet, tokenData]) => {
      const keyId = state.walletBlackboxKeyId[creatorWallet];
      const keypairData = blackbox.getKeyById(keyId);
      return {
        creatorWallet,
        tokenData,
        keyId,
        publicKey: keypairData?.publicKey,
        totalLamports: bonkBalances.get(tokenData.mint) || 0
      };
    });

    // Combine both platform tokens
    const tokensToProcess = [...pumpTokensToProcess, ...bonkTokensToProcess];

    // STEP 3: Process only tokens that have fees (with private keys)
    for (let i = 0; i < tokensToProcess.length; i += BATCH_SIZE) {
      const batch = tokensToProcess.slice(i, i + BATCH_SIZE);

      // Process batch in parallel
      const batchResults = await Promise.all(
        batch.map(async (token) => {
          const walletKey = token.creatorWallet;

          // Check per-wallet lock - skip if another operation is using this wallet
          if (state.walletLocks[walletKey]) {
            return {
              mint: token.tokenData.mint,
              symbol: token.tokenData.symbol,
              status: "skipped",
              reason: "Wallet locked by another operation"
            };
          }

          // Acquire per-wallet lock
          state.walletLocks[walletKey] = true;

          try {
            const mint = token.tokenData.mint;
            const distribution = state.feeDistribution[mint];

            // Load keypair first (needed for balance check and transfers)
            const keypairData = blackbox.getKeyById(token.keyId);
            const privateKey = keypairData.secretKey || keypairData.privateKey;
            const publicKey = keypairData.publicKey;

            // Check wallet has enough SOL to pay for claim transaction (~0.001 SOL min)
            const MIN_SOL_FOR_CLAIM = 0.001;
            const walletBalanceBeforeClaim = await umi.getBalance(publicKey) || 0;
            if (walletBalanceBeforeClaim < MIN_SOL_FOR_CLAIM) {
              // Track this wallet as needing funding
              if (!state.walletsNeedingFunding) state.walletsNeedingFunding = {};
              state.walletsNeedingFunding[mint] = {
                wallet: publicKey,
                balance: walletBalanceBeforeClaim,
                lastChecked: util.now(),
                symbol: token.tokenData.symbol
              };

              return {
                mint,
                symbol: token.tokenData.symbol,
                status: "skipped",
                reason: `Insufficient SOL for claim tx (${walletBalanceBeforeClaim.toFixed(6)} SOL < ${MIN_SOL_FOR_CLAIM} SOL needed)`
              };
            }

            // Wallet has enough - remove from needs funding list if it was there
            if (state.walletsNeedingFunding?.[mint]) {
              delete state.walletsNeedingFunding[mint];
            }

            // Claim fees - use appropriate method based on platform
            // Check both platform field AND letsBonkUrl (for tokens launched before platform field was added)
            const isBonk = token.tokenData.platform === 'bonk' || token.tokenData.letsBonkUrl;
            let claimResult;
            if (isBonk) {
              // LetsBonk uses Raydium LaunchLab + CPMM for fee collection
              const quotePair = token.tokenData.quotePair || 'SOL';
              claimResult = await pumpFun.collectAllRaydiumFees(privateKey, mint, quotePair);
            } else {
              // Pump.fun uses the SDK for fee collection
              const sdk = pumpFun.createSDK(token.keyId);
              claimResult = await sdk.collectCreatorFees();
            }

            // Use ACTUAL wallet balance as source of truth (self-healing for orphaned funds)
            // umi.getBalance returns SOL, convert to lamports for distribution math
            const MIN_RESERVE_LAMPORTS = 2000000;  // 0.002 SOL minimum for tx fees
            const RESERVE_PERCENTAGE = 0.02;       // 2% buffer for future operations
            const walletBalanceSOL = await umi.getBalance(publicKey) || 0;
            const walletBalanceLamports = Math.floor(walletBalanceSOL * 1e9);

            // Reserve the higher of: 2% of balance OR minimum 0.002 SOL
            const percentageReserve = Math.floor(walletBalanceLamports * RESERVE_PERCENTAGE);
            const reserveAmount = Math.max(MIN_RESERVE_LAMPORTS, percentageReserve);
            const totalLamports = Math.max(0, walletBalanceLamports - reserveAmount);

            // Skip if nothing to distribute
            if (totalLamports <= 0) {
              return {
                mint,
                symbol: token.tokenData.symbol,
                status: "skipped",
                reason: "No distributable balance after rent reserve"
              };
            }

            // Calculate distribution amounts based on actual wallet balance
            const creatorShare = Math.floor(totalLamports * (distribution.creator / 100));
            const lotteryShare = Math.floor(totalLamports * (distribution.lottery / 100));
            const buybackShare = Math.floor(totalLamports * (distribution.buybackBurn / 100));

            // Auto-transfer creator's share to their wallet (or CTO-overridden address)
            let creatorTransferSig = null;
            let creatorTransferFailed = false;

            // Check for CTO-overridden creator fee recipient (needed for pending tracking)
            const creatorFeeRecipient = state.creatorFeeRecipients?.[mint] || token.creatorWallet;

            // Transfer 98% of creator share, keep 2% buffer for future tx fees
            const CREATOR_PAYOUT_PERCENTAGE = 0.98;
            const creatorTransferAmount = Math.floor(creatorShare * CREATOR_PAYOUT_PERCENTAGE);

            if (creatorTransferAmount > 0) {
              try {
                const umiInstance = umi.createUmi();
                const umiWithIdentity = umi.setKeypairIdentity(umiInstance, privateKey);

                const transferBuilder = umi.transactionBuilder()
                  .add(umi.transferSol(umiWithIdentity, {
                    source: umiWithIdentity.identity,
                    destination: umi.publicKey(creatorFeeRecipient),
                    amount: umi.sol(creatorTransferAmount / 1e9)
                  }));

                const transferResult = await umi.safeSend(
                  umiWithIdentity,
                  transferBuilder,
                  umiWithIdentity.identity,
                  { commitment: 'processed', skipPreflight: true, maxAttempts: 3, confirmTimeoutMs: 30000 }
                );
                creatorTransferSig = transferResult.signature;

                // SUCCESS - Clear any pending transfer for this mint
                if (state.pendingCreatorTransfers[mint]) {
                  delete state.pendingCreatorTransfers[mint];
                }
              } catch (err) {
                // Transfer failed - track for retry
                creatorTransferFailed = true;

                // Add to pending (accumulates if already pending)
                const existing = state.pendingCreatorTransfers[mint];
                state.pendingCreatorTransfers[mint] = {
                  amount: (existing?.amount || 0) + creatorTransferAmount,
                  recipient: creatorFeeRecipient,
                  failedAt: existing?.failedAt || util.now(),
                  lastAttempt: util.now(),
                  attempts: (existing?.attempts || 0) + 1
                };
              }
            }

            // Return result with data needed for state updates
            return {
              mint,
              symbol: token.tokenData.symbol,
              status: "claimed",
              totalLamports,
              creatorShare,
              lotteryShare,
              buybackShare,
              claimSignature: claimResult.signature,
              creatorTransferSig,
              creatorTransferFailed
            };

          } catch (err) {
            return {
              mint: token.tokenData.mint,
              symbol: token.tokenData.symbol,
              status: "error",
              error: err.message
            };
          } finally {
            // Always release per-wallet lock
            state.walletLocks[walletKey] = false;
          }
        })
      );

      // Process batch results and update state (sequential to avoid race conditions)
      for (const result of batchResults) {
        if (result.status === "claimed") {
          // Update pools
          state.lotteryPools[result.mint].pool += result.lotteryShare;
          state.buybackPools[result.mint] += result.buybackShare;

          // Update per-token cumulative stats
          if (!state.tokenStats[result.mint]) {
            state.tokenStats[result.mint] = {
              totalFees: 0, totalCreator: 0, totalLottery: 0, totalBuyback: 0,
              claimCount: 0, lotteryCount: 0, buybackCount: 0
            };
          }
          state.tokenStats[result.mint].totalFees += result.totalLamports;
          state.tokenStats[result.mint].totalCreator += result.creatorShare;
          state.tokenStats[result.mint].claimCount++;

          // Award Av Points to the creator (1 point per 0.01 SOL = 100 points per SOL)
          const creatorWallet = state.tokensByMint[result.mint];
          if (creatorWallet && state.avPoints) {
            const pointsEarned = Math.floor(result.totalLamports / 10000000); // 0.01 SOL = 10M lamports = 1 point
            if (pointsEarned > 0) {
              if (!state.avPoints[creatorWallet]) {
                state.avPoints[creatorWallet] = { points: 0, lastEarned: null };
              }
              state.avPoints[creatorWallet].points += pointsEarned;
              state.avPoints[creatorWallet].lastEarned = util.now();
            }
          }

          // Update tracking
          if (!state.lastProcessed[result.mint]) {
            state.lastProcessed[result.mint] = {};
          }
          state.lastProcessed[result.mint].lastClaim = util.now();
          state.stats.totalFeesDistributed += result.totalLamports;

          // REACTIVATE: If token was inactive, remove from inactive list
          // Also clear tokenStatus entry to prevent state bloat (active is default)
          if (state.inactiveTokens[result.mint]) {
            delete state.inactiveTokens[result.mint];
            delete state.tokenStatus[result.mint];
          }

          // Record claim history
          if (!state.claimHistory[result.mint]) {
            state.claimHistory[result.mint] = [];
          }
          state.claimHistory[result.mint].push({
            timestamp: util.now(),
            totalLamports: result.totalLamports,
            creatorShare: result.creatorShare,
            lotteryShare: result.lotteryShare,
            buybackShare: result.buybackShare,
            claimSignature: result.claimSignature,
            creatorTransferSig: result.creatorTransferSig
          });

          // Keep only last 2 claims
          if (state.claimHistory[result.mint].length > 2) {
            state.claimHistory[result.mint] = state.claimHistory[result.mint].slice(-2);
          }

          results.push({
            mint: result.mint,
            symbol: result.symbol,
            status: "claimed",
            totalSOL: result.totalLamports / 1e9,
            distributed: {
              creator: result.creatorShare / 1e9,
              lottery: result.lotteryShare / 1e9,
              buyback: result.buybackShare / 1e9
            }
          });
        } else if (result.status === "error") {
          errors.push(result);
        } else {
          results.push(result);
        }
      }
    }

    // Return summary only (not full results array) to reduce response size
    const claimed = results.filter(r => r.status === "claimed");
    const skippedResults = results.filter(r => r.status === "skipped");
    const creatorTransfersFailed = claimed.filter(r => r.creatorTransferFailed).length;

    return {
      success: true,
      // Pagination info (round-robin processing)
      pagination: {
        tokensCheckedThisRun: paginatedTokens.length,
        maxPerRun: MAX_TOKENS_PER_RUN,
        nextCursor: state.processingCursors.fees,
        totalActive: activeTokens.length,
        estimatedFullCycleMinutes: Math.ceil(activeTokens.length / MAX_TOKENS_PER_RUN)
      },
      totalTokens: allTokens.length,
      activeTokens: activeTokens.length,
      pumpTokens: pumpTokens.length,
      bonkTokens: bonkTokens.length,
      inactiveSkipped: skippedInactive,
      tokensWithFees: tokensToProcess.length,
      processed: claimed.length,
      skipped: skippedResults.length,
      failed: errors.length,
      totalClaimedSOL: claimed.reduce((sum, r) => sum + (r.totalSOL || 0), 0),
      // Creator transfer tracking
      creatorTransfersFailed,
      pendingRetries: pendingRetryResults.length,
      pendingRetriesSucceeded: pendingRetryResults.filter(r => r.status === 'retry_success').length,
      pendingTransfersRemaining: Object.keys(state.pendingCreatorTransfers).length,
      errors: errors.length > 0 ? errors.slice(0, 10) : undefined,
      timestamp: util.now()
    };

  } finally {
    // Always release lock
    state.processingLocks.fees = false;
  }
}

/**
 * Process lotteries - Auto-run lotteries when pools hit threshold
 * Called automatically by timer.
 *
 * @internal
 * @parallel
 * @param {Object} inputs - Function inputs
 * @returns {Object} Lottery results
 */
async function processLotteries(_inputs) {
  // Check if automation is enabled
  if (!state.automationEnabled) {
    return { success: true, skipped: true, reason: "Automation disabled" };
  }

  // Check processing lock to prevent concurrent runs
  if (state.processingLocks.lottery) {
    return { success: true, skipped: true, reason: "Already processing lotteries" };
  }

  // Acquire lock
  state.processingLocks.lottery = true;

  const results = [];
  const errors = [];
  const BATCH_SIZE = 3; // Smaller batch for lotteries (more complex operations)

  try {
    // PAGINATION: Process only MAX_LOTTERIES_PER_RUN per tick (round-robin)
    const MAX_LOTTERIES_PER_RUN = 3;

    // Initialize cursor if missing (live contract migration)
    if (state.processingCursors == null) {
      state.processingCursors = { fees: 0, lottery: 0, buyback: 0 };
    }

    // Find all tokens with lottery pools above threshold
    // Note: We check eligibility here but read/modify pool values inside the processing loop
    const allEligibleTokens = Object.entries(state.lotteryPools)
      .filter(([_mint, poolData]) => poolData.pool >= state.thresholds.lotteryTrigger)
      .map(([mint]) => ({
        mint,
        creatorWallet: state.tokensByMint[mint],
        tokenData: state.launchedTokens[state.tokensByMint[mint]],
        keyId: state.walletBlackboxKeyId[state.tokensByMint[mint]]
      }));

    // Log status (only if eligible tokens exist)
    if (allEligibleTokens.length > 0) {
      console.log(`[Avina Lottery] Processing ${allEligibleTokens.length} eligible tokens (threshold: ${state.thresholds.lotteryTrigger / 1e9} SOL)`);
    }

    // Apply round-robin pagination
    let cursor = state.processingCursors.lottery % Math.max(1, allEligibleTokens.length);
    const eligibleTokens = allEligibleTokens.slice(cursor, cursor + MAX_LOTTERIES_PER_RUN);

    // Wrap around if needed
    const remaining = MAX_LOTTERIES_PER_RUN - eligibleTokens.length;
    if (remaining > 0 && cursor > 0) {
      eligibleTokens.push(...allEligibleTokens.slice(0, Math.min(remaining, cursor)));
    }

    // Update cursor for next run
    state.processingCursors.lottery = (cursor + eligibleTokens.length) % Math.max(1, allEligibleTokens.length);

    // Process in batches
    for (let i = 0; i < eligibleTokens.length; i += BATCH_SIZE) {
      const batch = eligibleTokens.slice(i, i + BATCH_SIZE);

      const batchResults = await Promise.all(
        batch.map(async (token) => {
          const walletKey = token.creatorWallet;

          // Check per-wallet lock - skip if another operation is using this wallet
          // Pool is NOT modified - we simply skip
          if (state.walletLocks[walletKey]) {
            return {
              mint: token.mint,
              symbol: token.tokenData.symbol,
              status: "skipped",
              reason: "Wallet locked by another operation"
            };
          }

          // Acquire per-wallet lock
          state.walletLocks[walletKey] = true;

          try {
            // Read current pool value NOW (it may have changed since eligibility check)
            const currentPool = state.lotteryPools[token.mint]?.pool || 0;

            // Re-check threshold - another operation may have used the pool
            if (currentPool < state.thresholds.lotteryTrigger) {
              return {
                mint: token.mint,
                symbol: token.tokenData.symbol,
                status: "skipped",
                reason: "Pool below threshold (already processed)"
              };
            }

            // Use 98% of pool for prize, keep 2% buffer for future tx fees
            const PAYOUT_PERCENTAGE = 0.98;
            const prizeAmount = Math.floor(currentPool * PAYOUT_PERCENTAGE);

            // Get token holders - top 100 only
            const allHolders = await umi.snapshotTokenHolders(token.mint, 1, [], { includeZeroBalances: false });
            const holders = (allHolders || [])
              .sort((a, b) => (b.balance || b.amount || 0) - (a.balance || a.amount || 0))
              .slice(0, 100);

            if (!holders || holders.length === 0) {
              // No holders - pool is NOT modified, just skip
              return {
                mint: token.mint,
                symbol: token.tokenData.symbol,
                status: "skipped",
                reason: "No token holders found"
              };
            }

            // Use VRF to select winner from top 100
            const winnerResult = await vrfApi.selectFromArray(holders, 1);
            const winner = winnerResult.result[0];
            const winnerAddress = winner.owner || winner.address || winner;

            // Transfer prize to winner with memo
            const keypairData = blackbox.getKeyById(token.keyId);
            const privateKey = keypairData.secretKey || keypairData.privateKey;
            const holdersCount = holders.length;

            const umiInstance = umi.createUmi();
            const umiWithIdentity = umi.setKeypairIdentity(umiInstance, privateKey);

            // Create memo: "Winner picked from top X holders - Avina Lottery"
            const memoText = `Winner picked from top ${holdersCount} holder${holdersCount === 1 ? '' : 's'} - Avina Lottery`;

            const transferBuilder = umi.transactionBuilder()
              .add(umi.transferSol(umiWithIdentity, {
                source: umiWithIdentity.identity,
                destination: umi.publicKey(winnerAddress),
                amount: umi.sol(prizeAmount / 1e9)
              }))
              .add(umi.addMemo(umiWithIdentity, { memo: memoText }));

            const transferResult = await umi.safeSend(
              umiWithIdentity,
              transferBuilder,
              umiWithIdentity.identity,
              { commitment: 'processed', skipPreflight: true, maxAttempts: 3, confirmTimeoutMs: 30000 }
            );

            // SUCCESS - Now subtract from pool (zero after success pattern)
            state.lotteryPools[token.mint].pool -= prizeAmount;

            console.log(`[Avina Lottery] 🎰 ${token.tokenData.symbol}: Winner ${util.shortenAddress(winnerAddress)} won ${(prizeAmount / 1e9).toFixed(4)} SOL (top ${holders.length} holders)`);

            return {
              mint: token.mint,
              symbol: token.tokenData.symbol,
              status: "lottery_complete",
              winnerAddress,
              prizeAmount,
              signature: transferResult.signature,
              proof: winnerResult.proof,
              holdersCount: holders.length
            };

          } catch (err) {
            // Error - pool is NOT modified, funds remain safe
            return {
              mint: token.mint,
              symbol: token.tokenData?.symbol,
              status: "error",
              error: err.message
            };
          } finally {
            // Always release per-wallet lock
            state.walletLocks[walletKey] = false;
          }
        })
      );

      // Process batch results and update state
      for (const result of batchResults) {
        if (result.status === "lottery_complete") {
          // Record lottery history
          if (!state.lotteryHistory[result.mint]) {
            state.lotteryHistory[result.mint] = [];
          }
          state.lotteryHistory[result.mint].push({
            timestamp: util.now(),
            winner: result.winnerAddress,
            prizeSOL: result.prizeAmount / 1e9,
            signature: result.signature,
            proof: result.proof,
            holdersCount: result.holdersCount
          });

          // Keep only last 2 lotteries
          if (state.lotteryHistory[result.mint].length > 2) {
            state.lotteryHistory[result.mint] = state.lotteryHistory[result.mint].slice(-2);
          }

          // Update tracking
          if (!state.lastProcessed[result.mint]) {
            state.lastProcessed[result.mint] = {};
          }
          state.lastProcessed[result.mint].lastLottery = util.now();
          state.stats.totalLotteryDistributed += result.prizeAmount;

          // Update per-token cumulative stats
          if (state.tokenStats[result.mint]) {
            state.tokenStats[result.mint].totalLottery += result.prizeAmount;
            state.tokenStats[result.mint].lotteryCount++;
          }

          results.push({
            mint: result.mint,
            symbol: result.symbol,
            status: "lottery_complete",
            winner: util.shortenAddress(result.winnerAddress),
            prizeSOL: result.prizeAmount / 1e9,
            holdersCount: result.holdersCount
          });
        } else if (result.status === "error") {
          // Error - no refund needed, pool was never modified
          errors.push({ mint: result.mint, error: result.error });
        } else {
          // Skipped - no refund needed, pool was never modified
          results.push(result);
        }
      }
    }

    // Return summary only (not full results array) to reduce response size
    const completed = results.filter(r => r.status === "lottery_complete");
    const skippedResults = results.filter(r => r.status === "skipped");

    return {
      success: true,
      // Pagination info (round-robin processing)
      pagination: {
        eligibleThisRun: eligibleTokens.length,
        totalEligible: allEligibleTokens.length,
        maxPerRun: MAX_LOTTERIES_PER_RUN,
        nextCursor: state.processingCursors.lottery
      },
      lotteriesRun: completed.length,
      skipped: skippedResults.length,
      failed: errors.length,
      // Include totals for monitoring
      totalPrizeSOL: completed.reduce((sum, r) => sum + (r.prizeSOL || 0), 0),
      // Only include errors (limit to 10) for debugging
      errors: errors.length > 0 ? errors.slice(0, 10) : undefined,
      timestamp: util.now()
    };

  } finally {
    // Always release lock
    state.processingLocks.lottery = false;
  }
}

/**
 * Process buybacks - Auto-execute buyback/burn when pools hit threshold
 * Called automatically by timer.
 *
 * @internal
 * @parallel
 * @param {Object} inputs - Function inputs
 * @returns {Object} Buyback results
 */
async function processBuybacks(_inputs) {
  // Check if automation is enabled
  if (!state.automationEnabled) {
    return { success: true, skipped: true, reason: "Automation disabled" };
  }

  // Check processing lock to prevent concurrent runs
  if (state.processingLocks.buyback) {
    return { success: true, skipped: true, reason: "Already processing buybacks" };
  }

  // Acquire lock
  state.processingLocks.buyback = true;

  const results = [];
  const errors = [];
  const BATCH_SIZE = 2; // Small batch for buybacks (OKX rate limited + complex operations)

  try {
    // PAGINATION: Process only MAX_BUYBACKS_PER_RUN per tick (round-robin)
    const MAX_BUYBACKS_PER_RUN = 2; // Very small due to OKX rate limits

    // Initialize cursor if missing (live contract migration)
    if (state.processingCursors == null) {
      state.processingCursors = { fees: 0, lottery: 0, buyback: 0 };
    }

    // Find all tokens with buyback pools above threshold
    // Note: We check eligibility here but read/modify pool values inside the processing loop
    const allEligibleTokens = Object.entries(state.buybackPools)
      .filter(([_mint, amount]) => amount >= state.thresholds.buybackTrigger)
      .map(([mint]) => ({
        mint,
        creatorWallet: state.tokensByMint[mint],
        tokenData: state.launchedTokens[state.tokensByMint[mint]],
        keyId: state.walletBlackboxKeyId[state.tokensByMint[mint]]
      }));

    // Log status (only if eligible tokens exist)
    if (allEligibleTokens.length > 0) {
      console.log(`[Avina Buyback] Processing ${allEligibleTokens.length} eligible tokens (threshold: ${state.thresholds.buybackTrigger / 1e9} SOL)`);
    }

    // Apply round-robin pagination
    let cursor = state.processingCursors.buyback % Math.max(1, allEligibleTokens.length);
    const eligibleTokens = allEligibleTokens.slice(cursor, cursor + MAX_BUYBACKS_PER_RUN);

    // Wrap around if needed
    const remaining = MAX_BUYBACKS_PER_RUN - eligibleTokens.length;
    if (remaining > 0 && cursor > 0) {
      eligibleTokens.push(...allEligibleTokens.slice(0, Math.min(remaining, cursor)));
    }

    // Update cursor for next run
    state.processingCursors.buyback = (cursor + eligibleTokens.length) % Math.max(1, allEligibleTokens.length);

    // Process in batches
    for (let i = 0; i < eligibleTokens.length; i += BATCH_SIZE) {
      const batch = eligibleTokens.slice(i, i + BATCH_SIZE);

      const batchResults = await Promise.all(
        batch.map(async (token) => {
          const walletKey = token.creatorWallet;

          // Check per-wallet lock - skip if another operation is using this wallet
          // Pool is NOT modified - we simply skip
          if (state.walletLocks[walletKey]) {
            return {
              mint: token.mint,
              symbol: token.tokenData.symbol,
              status: "skipped",
              reason: "Wallet locked by another operation"
            };
          }

          // Acquire per-wallet lock
          state.walletLocks[walletKey] = true;

          try {
            // Read current pool value NOW (it may have changed since eligibility check)
            const currentPool = state.buybackPools[token.mint] || 0;

            // Re-check threshold - another operation may have used the pool
            if (currentPool < state.thresholds.buybackTrigger) {
              return {
                mint: token.mint,
                symbol: token.tokenData.symbol,
                status: "skipped",
                reason: "Pool below threshold (already processed)"
              };
            }

            // Use 98% of pool for buyback, keep 2% buffer for future tx fees
            const PAYOUT_PERCENTAGE = 0.98;
            const buybackAmount = Math.floor(currentPool * PAYOUT_PERCENTAGE);

            const keypairData = blackbox.getKeyById(token.keyId);
            const privateKey = keypairData.secretKey || keypairData.privateKey;

            const solAmount = buybackAmount / 1e9;

            // Swap SOL for the token via OKX (rate limited by SwapQueue)
            // okx.swap() auto-handles WSOL wrapping and Token2022 ATA creation using blackbox
            const swapResult = await okx.swap('SOL', token.mint, solAmount, keypairData.publicKey, 0.02);

            // Create UMI instance with signer identity
            const umiInstance = umi.createUmi();
            const umiWithIdentity = umi.setKeypairIdentity(umiInstance, privateKey);

            // Sign and send the swap transaction (handles both base58 and base64)
            const sendResult = await umi.signAndSendBase64Transaction(
              umiWithIdentity,
              swapResult.transaction.data,
              umiWithIdentity.identity,
              { commitment: 'processed', skipPreflight: true, maxRetries: 0 }
            );

            console.log(`[Avina Buyback] ✅ Swap sent on-chain: ${sendResult} for ${token.tokenData.symbol}`);

            // Wait a moment for token balance to update
            await util.sleep(2000);

            // Get token balance to burn
            const tokenBalance = await umi.getTokenBalance(keypairData.publicKey, token.mint);

            let burnSignature = null;
            if (tokenBalance > 0) {
              // Burn the tokens (Pump.fun tokens all use 6 decimals)
              const burnResult = await umi.contractBurnTokens(token.mint, privateKey, tokenBalance, 6, false);
              burnSignature = burnResult?.signature;
              console.log(`[Avina Buyback] 🔥 Burned ${tokenBalance} tokens for ${token.tokenData.symbol}: ${burnSignature}`);
            } else {
              console.log(`[Avina Buyback] ⚠️ No tokens to burn for ${token.tokenData.symbol} (balance: 0)`);
            }

            // SUCCESS - Now subtract from pool (zero after success pattern)
            state.buybackPools[token.mint] -= buybackAmount;

            return {
              mint: token.mint,
              symbol: token.tokenData.symbol,
              status: "buyback_complete",
              buybackAmount,
              solSpent: solAmount,
              tokensBurned: tokenBalance,
              swapSignature: sendResult.signature,
              burnSignature
            };

          } catch (err) {
            // Error - pool is NOT modified, funds remain safe
            return {
              mint: token.mint,
              symbol: token.tokenData?.symbol,
              status: "error",
              error: err.message
            };
          } finally {
            // Always release per-wallet lock
            state.walletLocks[walletKey] = false;
          }
        })
      );

      // Process batch results and update state
      for (const result of batchResults) {
        if (result.status === "buyback_complete") {
          // Record buyback history
          if (!state.buybackHistory[result.mint]) {
            state.buybackHistory[result.mint] = [];
          }
          state.buybackHistory[result.mint].push({
            timestamp: util.now(),
            solSpent: result.solSpent,
            tokensBurned: result.tokensBurned,
            swapSignature: result.swapSignature
          });

          // Keep only last 2 buybacks
          if (state.buybackHistory[result.mint].length > 2) {
            state.buybackHistory[result.mint] = state.buybackHistory[result.mint].slice(-2);
          }

          // Update tracking
          if (!state.lastProcessed[result.mint]) {
            state.lastProcessed[result.mint] = {};
          }
          state.lastProcessed[result.mint].lastBuyback = util.now();
          state.stats.totalBuybackBurned += result.buybackAmount;

          // Update per-token cumulative stats
          if (state.tokenStats[result.mint]) {
            state.tokenStats[result.mint].totalBuyback += result.buybackAmount;
            state.tokenStats[result.mint].buybackCount++;
          }

          results.push({
            mint: result.mint,
            symbol: result.symbol,
            status: "buyback_complete",
            solSpent: result.solSpent,
            tokensBurned: result.tokensBurned
          });
        } else if (result.status === "error") {
          // Error - no refund needed, pool was never modified
          errors.push({ mint: result.mint, error: result.error });
        } else {
          // Skipped - no refund needed, pool was never modified
          results.push(result);
        }
      }
    }

    // Return summary only (not full results array) to reduce response size
    const completed = results.filter(r => r.status === "buyback_complete");
    const skippedResults = results.filter(r => r.status === "skipped");

    return {
      success: true,
      // Pagination info (round-robin processing)
      pagination: {
        eligibleThisRun: eligibleTokens.length,
        totalEligible: allEligibleTokens.length,
        maxPerRun: MAX_BUYBACKS_PER_RUN,
        nextCursor: state.processingCursors.buyback
      },
      buybacksExecuted: completed.length,
      skipped: skippedResults.length,
      failed: errors.length,
      // Include totals for monitoring
      totalSOLSpent: completed.reduce((sum, r) => sum + (r.solSpent || 0), 0),
      totalTokensBurned: completed.reduce((sum, r) => sum + (r.tokensBurned || 0), 0),
      // Only include errors (limit to 10) for debugging
      errors: errors.length > 0 ? errors.slice(0, 10) : undefined,
      timestamp: util.now()
    };

  } finally {
    // Always release lock
    state.processingLocks.buyback = false;
  }
}

/**
 * Simple Automation - Runs every 60s
 * For each token: claim fees → distribute to creator/lottery/buyback → burn any tokens in wallet
 *
 * @internal
 * @parallel
 */
async function runAutomation(_inputs) {
  if (!state.automationEnabled) return { success: true, skipped: true };
  if (state.processingLocks.automation) return { success: true, skipped: true };
  state.processingLocks.automation = true;

  const MIN_SOL = 0.05;  // Minimum balance to process (after claim)
  const MIN_SOL_FOR_CLAIM = 0.0004;  // Minimum wallet balance to attempt claim tx (user lowered)
  const RESERVE = 0.002; // Keep for rent
  let processed = 0;
  let skippedLowBalance = 0;
  let skippedSignerFail = 0;
  let skippedNeedsFunding = 0;

  try {
    // Get all active tokens (both Pump.fun and LetsBonk)
    const isBonkToken = (t) => t.platform === 'bonk' || t.letsBonkUrl;
    const allTokens = Object.entries(state.launchedTokens)
      .filter(([_, t]) => !state.inactiveTokens?.[t.mint])
      .map(([creatorWallet, t]) => {
        const keyId = state.walletBlackboxKeyId[creatorWallet];
        if (!keyId) return null;
        const kp = blackbox.getKeyById(keyId);
        if (!kp?.publicKey) return null;
        return { creatorWallet, ...t, keyId, publicKey: kp.publicKey, privateKey: kp.secretKey || kp.privateKey };
      })
      .filter(Boolean);

    // Separate tokens by platform
    const pumpTokens = allTokens.filter(t => !isBonkToken(t));
    const bonkTokens = allTokens.filter(t => isBonkToken(t));

    // Bulk fetch wallet SOL balances for all tokens
    const allPublicKeys = allTokens.map(t => t.publicKey);
    const walletBalances = await umi.bulkGetBalance(allPublicKeys).catch(() => allPublicKeys.map(() => 0));
    const walletBalanceMap = new Map(allPublicKeys.map((pk, i) => [pk, walletBalances[i]]));

    // Get Pump.fun vault balances (bulk)
    const pumpPublicKeys = pumpTokens.map(t => t.publicKey);
    const pumpVaultBalances = await pumpFun.bulkGetCreatorVaultBalances(pumpPublicKeys).catch((err) => {
      console.log(`[Avina] ⚠️ bulkGetCreatorVaultBalances failed: ${err.message}`);
      return new Map();
    });

    // Log vault balance summary
    if (pumpVaultBalances.size > 0) {
      const nonZeroVaults = Array.from(pumpVaultBalances.entries())
        .filter(([_, v]) => v.balanceSOL > 0)
        .sort((a, b) => b[1].balanceSOL - a[1].balanceSOL);  // Sort by balance descending
      const topBalances = nonZeroVaults.slice(0, 3).map(([k, v]) => `${k.slice(0, 8)}...=${v.balanceSOL.toFixed(4)}`);
      console.log(`[Avina] Vault balances: ${pumpVaultBalances.size} checked, ${nonZeroVaults.length} with balance${topBalances.length > 0 ? ` (top: ${topBalances.join(', ')})` : ''}`);
    }

    // Get Raydium vault balances for LetsBonk tokens (individual calls, batched)
    const bonkVaultBalanceMap = new Map();
    for (const t of bonkTokens) {
      const quotePair = t.quotePair || 'SOL';
      const result = await pumpFun.getRaydiumLaunchLabFeeBalance(t.publicKey, quotePair).catch(() => ({ balanceSOL: 0 }));
      bonkVaultBalanceMap.set(t.publicKey, { balanceSOL: result.balanceSOL || 0 });
    }

    // Pre-filter: skip tokens with no vault balance AND < 0.1 SOL in wallet
    // If vault shows ANY balance (even small), process it - bulk check may underreport
    const PRE_FILTER_MIN = 0.1;
    const eligibleTokens = allTokens.filter(t => {
      const walletBal = walletBalanceMap.get(t.publicKey) || 0;
      // Use appropriate vault balance based on platform
      const vaultBal = isBonkToken(t)
        ? (bonkVaultBalanceMap.get(t.publicKey)?.balanceSOL || 0)
        : (pumpVaultBalances.get?.(t.publicKey)?.balanceSOL || 0);
      // If vault has any balance, always process (vault check may underreport)
      // Only apply wallet minimum when vault is completely empty
      return vaultBal > 0 || walletBal >= PRE_FILTER_MIN;
    });
    const preSkipped = allTokens.length - eligibleTokens.length;
    if (preSkipped > 0) {
      console.log(`[Avina] Skipped ${preSkipped} tokens with < ${PRE_FILTER_MIN} SOL in wallet+vault`);
    }

    // Process each eligible token sequentially
    for (const t of eligibleTokens) {
      try {
        // 0. CHECK WALLET HAS ENOUGH FOR CLAIM TX GAS
        const walletBal = walletBalanceMap.get(t.publicKey) || 0;
        if (walletBal < MIN_SOL_FOR_CLAIM) {
          const vaultBal = isBonkToken(t)
            ? (bonkVaultBalanceMap.get(t.publicKey)?.balanceSOL || 0)
            : (pumpVaultBalances.get?.(t.publicKey)?.balanceSOL || 0);
          if (vaultBal > 0) {
            console.log(`[Avina] 💸 ${t.symbol}: Needs funding for claim (wallet=${walletBal.toFixed(4)} < ${MIN_SOL_FOR_CLAIM}, vault=${vaultBal.toFixed(4)})`);
          }
          skippedNeedsFunding++;
          continue;
        }

        // 1. CLAIM FEES - use appropriate method based on platform
        if (isBonkToken(t)) {
          // LetsBonk: use Raydium LaunchLab + CPMM fee collection
          const privateKeyBase58 = bs58.encode(t.privateKey);
          const quotePair = t.quotePair || 'SOL';
          const raydiumResult = await pumpFun.collectAllRaydiumFees(privateKeyBase58, t.mint, quotePair).catch((e) => {
            console.log(`[Avina] ⚠️ ${t.symbol}: Raydium claim failed - ${e.message}`);
            return { launchlab: { skipped: true }, cpmm: { skipped: true } };
          });
          if (raydiumResult?.launchlab?.skipped && raydiumResult?.cpmm?.skipped) {
            const reason = raydiumResult.launchlab.reason || raydiumResult.cpmm.reason || 'no fees';
            console.log(`[Avina] ⚠️ ${t.symbol}: Raydium claim skipped - ${reason}`);
          }
        } else {
          // Pump.fun: use Pump.fun SDK fee collection
          const claimResult = await pumpFun.createSDK(t.keyId).collectCreatorFees().catch((e) => {
            console.log(`[Avina] ⚠️ ${t.symbol}: Pump claim failed - ${e.message}`);
            return { skipped: true, reason: e.message };
          });
          if (claimResult?.skipped) {
            console.log(`[Avina] ⚠️ ${t.symbol}: Pump claim skipped - ${claimResult.reason || 'unknown'}`);
          }
        }

        // 2. CHECK BALANCE (re-fetch after claim since it changed)
        const balance = await umi.getBalance(t.publicKey).catch(() => walletBalanceMap.get(t.publicKey) || 0);
        if (balance < MIN_SOL) {
          const preWallet = walletBalanceMap.get(t.publicKey) || 0;
          const preVault = isBonkToken(t)
            ? (bonkVaultBalanceMap.get(t.publicKey)?.balanceSOL || 0)
            : (pumpVaultBalances.get?.(t.publicKey)?.balanceSOL || 0);
          console.log(`[Avina] ⚠️ ${t.symbol}: Low balance after claim (${balance.toFixed(4)} SOL < ${MIN_SOL}). Pre-filter: wallet=${preWallet.toFixed(4)}, vault=${preVault.toFixed(4)}`);
          skippedLowBalance++;
          continue;
        }

        const distributable = balance - RESERVE;
        const dist = state.feeDistribution[t.mint] || { creator: 50, lottery: 25, buybackBurn: 25 };
        const recipient = state.creatorFeeRecipients?.[t.mint] || t.creatorWallet;

        let umiWithId;
        try {
          umiWithId = umi.setKeypairIdentity(umi.createUmi(), t.privateKey);
        } catch (e) {
          console.log(`[Avina] ⚠️ ${t.symbol}: Failed to create signer - ${e.message}`);
          skippedSignerFail++;
          continue;
        }

        // 3. CREATOR TRANSFER + PLATFORM FEE (2.5% of creator's share)
        const PLATFORM_FEE_WALLET = "8jKKTLKu7LSyA2aQeqwok8UMPAux7XghvRWTy1SU6Tv";
        const creatorGross = distributable * (dist.creator / 100);
        const platformFeeSOL = creatorGross * 0.025;  // 2.5% platform fee
        const creatorSOL = creatorGross - platformFeeSOL;  // 97.5% to creator
        if (creatorGross > 0.001) {
          await umi.safeSend(umiWithId, umi.transactionBuilder()
            .add(umi.transferSol(umiWithId, { source: umiWithId.identity, destination: umi.publicKey(recipient), amount: umi.sol(creatorSOL) }))
            .add(umi.transferSol(umiWithId, { source: umiWithId.identity, destination: umi.publicKey(PLATFORM_FEE_WALLET), amount: umi.sol(platformFeeSOL) })),
            umiWithId.identity, { commitment: 'processed', skipPreflight: true }).catch(() => null);
          console.log(`[Avina] 👤 ${t.symbol}: ${creatorSOL.toFixed(4)} SOL → ${util.shortenAddress(recipient)} | 💎 ${platformFeeSOL.toFixed(4)} SOL → ProofNetwork`);
        }

        // 4. LOTTERY (Moonshot) - Top 100 holders only
        const lotterySOL = distributable * (dist.lottery / 100);
        if (lotterySOL > 0.005) {
          const allHolders = await umi.snapshotTokenHolders(t.mint, 1, [], { includeZeroBalances: false }).catch(() => []);
          // Sort by balance descending and take top 100
          const holders = allHolders
            .sort((a, b) => (b.balance || b.amount || 0) - (a.balance || a.amount || 0))
            .slice(0, 100);
          if (holders?.length > 0) {
            const pick = await vrfApi.selectFromArray(holders, 1);
            const winner = pick.result[0]?.wallet || pick.result[0]?.owner || pick.result[0];
            // Validate winner is a valid address string
            if (!winner || typeof winner !== 'string' || winner.length < 32) {
              console.log(`[Avina] ⚠️ ${t.symbol}: Invalid lottery winner from VRF, skipping`);
            } else {
              const lotteryMemo = `Avina Moonshot: ${t.symbol} | ${lotterySOL.toFixed(4)} SOL | Winner from top ${holders.length} holders | VRF verified`;
              const lotteryTx = await umi.safeSend(umiWithId, umi.transactionBuilder()
                .add(umi.transferSol(umiWithId, { source: umiWithId.identity, destination: umi.publicKey(winner), amount: umi.sol(lotterySOL) }))
                .add(umi.addMemo(umiWithId, { memo: lotteryMemo })),
                umiWithId.identity, { commitment: 'processed', skipPreflight: true }).catch(() => null);
            if (!state.lotteryHistory[t.mint]) state.lotteryHistory[t.mint] = [];
            state.lotteryHistory[t.mint].push({ winner, amount: Math.floor(lotterySOL * 1e9), timestamp: util.now() });
            if (state.lotteryHistory[t.mint].length > 50) state.lotteryHistory[t.mint].shift();
            console.log(`[Avina] 🎰 ${t.symbol}: ${util.shortenAddress(winner)} won ${lotterySOL.toFixed(4)} SOL (top ${holders.length} holders)`);

            // Broadcast Moonshot win to Telegram (convert base64 signature to base58 for Solscan)
            let sigBase58 = null;
            if (lotteryTx?.signature) {
              try {
                sigBase58 = bs58.encode(Buffer.from(lotteryTx.signature, 'base64'));
              } catch (e) {
                // If conversion fails, signature might already be base58 or invalid
                sigBase58 = lotteryTx.signature;
              }
            }
            broadcastMoonshot({
              symbol: t.symbol,
              mint: t.mint,
              winner,
              prizeSOL: lotterySOL,
              holdersCount: holders.length,
              signature: sigBase58
            }).catch(() => {});
            }
          }
        }

        // 5. BUYBACK - swap SOL to token (use 98% to leave room for tx fees)
        const buybackSOL = distributable * (dist.buybackBurn / 100) * 0.98;
        let tokensBought = 0;
        if (buybackSOL > 0.01) {
          await umi.ensureAta(t.publicKey, t.mint, t.privateKey).catch(() => null);
          const swap = await okx.swap("So11111111111111111111111111111111111111112", t.mint, buybackSOL, t.publicKey, 0.05).catch(() => null);
          if (swap?.transaction?.data) {
            const sig = await umi.signAndSendBase64Transaction(umiWithId, swap.transaction.data, umiWithId.identity, { commitment: 'processed', skipPreflight: true }).catch(() => null);
            // Parse the swap tx to get exact tokens received
            if (sig) {
              const parsed = await umi.parseTransaction(sig, { includeTokenBalances: true }).catch(() => null);
              if (parsed?.tokenBalanceChanges) {
                const tokenChange = parsed.tokenBalanceChanges.find(c => c.mint === t.mint && c.owner === t.publicKey);
                if (tokenChange && tokenChange.change > 0) {
                  tokensBought = tokenChange.change;
                }
              }
            }
          }
        }

        // 6. BURN tokens received from swap (or all tokens if parse failed)
        const tokenBal = tokensBought > 0 ? tokensBought : await umi.getTokenBalance(t.publicKey, t.mint).catch(() => 0);
        if (tokenBal > 0) {
          const burnResult = await umi.contractBurnTokens(t.mint, t.privateKey, tokenBal, t.decimals || 6, false).catch(() => null);
          if (!state.buybackHistory) state.buybackHistory = {};
          if (!state.buybackHistory[t.mint]) state.buybackHistory[t.mint] = [];
          state.buybackHistory[t.mint].push({ tokensBurned: tokenBal, timestamp: util.now() });
          if (state.buybackHistory[t.mint].length > 50) state.buybackHistory[t.mint].shift();
          console.log(`[Avina] 🔥 ${t.symbol}: Burned ${tokenBal} tokens`);

          // Broadcast burn to Telegram (non-blocking)
          if (burnResult?.signature) {
            broadcastBurn({
              symbol: t.symbol,
              mint: t.mint,
              tokensBurned: tokenBal,
              signature: burnResult.signature,
              platform: t.platform
            }).catch(err => console.log(`[Avina] Telegram burn broadcast failed: ${err.message}`));
          }
        }

        // Award Av Points to creator (1 point per 0.01 SOL distributed)
        if (state.avPoints && distributable > 0) {
          const pointsEarned = Math.floor((distributable * 1e9) / 10000000); // 0.01 SOL = 1 point
          if (pointsEarned > 0) {
            if (!state.avPoints[t.creatorWallet]) {
              state.avPoints[t.creatorWallet] = { points: 0, lastEarned: null };
            }
            state.avPoints[t.creatorWallet].points += pointsEarned;
            state.avPoints[t.creatorWallet].lastEarned = util.now();
          }
        }

        state.lastFeeTime[t.mint] = util.now();
        processed++;
      } catch (e) { /* ignore individual token errors */ }
    }

    const skipped = skippedLowBalance + skippedSignerFail + skippedNeedsFunding;
    if (allTokens.length > 0) {
      console.log(`[Avina] ✅ Automation: ${processed}/${allTokens.length} processed (${pumpTokens.length} pump, ${bonkTokens.length} bonk), ${skippedLowBalance} low balance, ${skippedSignerFail} signer errors, ${skippedNeedsFunding} needs funding`);
    }
    return { success: true, processed, total: allTokens.length, pumpTokens: pumpTokens.length, bonkTokens: bonkTokens.length, skippedLowBalance, skippedSignerFail, skippedNeedsFunding, skipped };
  } finally {
    state.processingLocks.automation = false;
  }
}

// Backwards compatibility - old timers may call this
async function processAutomation(inputs) {
  return runAutomation(inputs);
}


/**
 * Prune inactive tokens - Runs hourly to mark dormant tokens as inactive
 * Also checks inactive tokens for new fees and reactivates them.
 *
 * @internal
 * @parallel
 * @param {Object} inputs - Function inputs
 * @returns {Object} Pruning results
 */
async function pruneInactiveTokens(_inputs) {
  // Check if automation is enabled
  if (!state.automationEnabled) {
    return { success: true, skipped: true, reason: "Automation disabled" };
  }

  const now = util.now();
  const INACTIVE_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
  const MIN_FEE_FOR_REACTIVATION = 0.005; // Same as processAllTokens threshold
  const BALANCE_CHECK_CHUNK = 50; // Smaller chunks for hourly task

  const allTokens = Object.entries(state.launchedTokens);
  let markedInactive = 0;
  let reactivated = 0;
  let stillInactive = 0;
  let stillActive = 0;

  // PHASE 1: Check inactive tokens for new fees (reactivation)
  const inactiveMints = Object.keys(state.inactiveTokens);
  if (inactiveMints.length > 0) {
    // Build map of inactive token public keys
    const inactiveKeyMap = new Map(); // publicKey -> { mint, creatorWallet, keyId }
    for (const [creatorWallet, tokenData] of allTokens) {
      if (state.inactiveTokens[tokenData.mint]) {
        const keyId = state.walletBlackboxKeyId[creatorWallet];
        if (keyId) {
          const keypairData = blackbox.getKeyById(keyId);
          if (keypairData?.publicKey) {
            inactiveKeyMap.set(keypairData.publicKey, {
              mint: tokenData.mint,
              creatorWallet,
              keyId
            });
          }
        }
      }
    }

    // Check balances in chunks (both vault fees AND wallet SOL balance)
    const inactiveKeys = Array.from(inactiveKeyMap.keys());
    for (let i = 0; i < inactiveKeys.length; i += BALANCE_CHECK_CHUNK) {
      const chunk = inactiveKeys.slice(i, i + BALANCE_CHECK_CHUNK);

      // Check vault fees
      const vaultBalances = await pumpFun.bulkGetCreatorVaultBalances(chunk, 10);

      // Also check actual wallet SOL balances (in case fees were manually claimed)
      const walletBalances = new Map();
      for (const pubKey of chunk) {
        try {
          const bal = await umi.getBalance(pubKey);
          walletBalances.set(pubKey, bal || 0);
        } catch {
          walletBalances.set(pubKey, 0);
        }
      }

      for (const pubKey of chunk) {
        const vaultBal = vaultBalances.get(pubKey)?.balanceSOL || 0;
        const walletBal = walletBalances.get(pubKey) || 0;

        // Reactivate if either vault has fees OR wallet has SOL balance
        if (vaultBal >= MIN_FEE_FOR_REACTIVATION || walletBal >= MIN_FEE_FOR_REACTIVATION) {
          const tokenInfo = inactiveKeyMap.get(pubKey);
          if (tokenInfo) {
            // Reactivate this token - remove from inactive list and clear tokenStatus
            // to prevent state bloat (active status is the default)
            delete state.inactiveTokens[tokenInfo.mint];
            delete state.tokenStatus[tokenInfo.mint];
            reactivated++;
          }
        }
      }

      // Breathe between chunks
      if (i + BALANCE_CHECK_CHUNK < inactiveKeys.length) {
        await util.breathe();
      }
    }

    stillInactive = Object.keys(state.inactiveTokens).length;
  }

  // PHASE 2: Mark active tokens as inactive if dormant 7+ days
  for (const [_creatorWallet, tokenData] of allTokens) {
    const mint = tokenData.mint;

    // Skip if already inactive (and not just reactivated)
    if (state.inactiveTokens[mint]) {
      continue;
    }

    // Check last fee activity
    const lastClaim = state.lastProcessed[mint]?.lastClaim || 0;
    const timeSinceLastClaim = now - lastClaim;

    // Only mark inactive if token HAD activity before and went dormant 7+ days
    // Never mark tokens inactive just because they haven't been claimed yet
    // (they might have fees waiting - let automation try them first)
    if (lastClaim > 0 && timeSinceLastClaim > INACTIVE_THRESHOLD_MS) {
      state.inactiveTokens[mint] = true;
      state.tokenStatus[mint] = {
        status: 'inactive',
        lastFeeActivity: lastClaim,
        markedInactiveAt: now,
        reason: `No fees for ${Math.floor(timeSinceLastClaim / (24 * 60 * 60 * 1000))} days`
      };
      markedInactive++;
    } else {
      stillActive++;
    }
  }

  return {
    success: true,
    totalTokens: allTokens.length,
    reactivated,
    markedInactive,
    stillInactive,
    stillActive,
    totalInactive: Object.keys(state.inactiveTokens).length,
    timestamp: now
  };
}

/**
 * Get claim history for a token (last 2 claims stored)
 *
 * @param {Object} inputs - Function inputs
 * @param {string} inputs.mintAddress - Token mint address
 * @param {number} [inputs.offset] - Offset for pagination
 * @returns {Object} Claim history
 */
function getClaimHistory(inputs) {
  const { mintAddress, offset } = inputs;
  const limit = 2;  // Max 2 items stored internally
  const skip = offset || 0;

  const history = state.claimHistory[mintAddress] || [];
  const reversed = history.slice().reverse();
  const paginated = reversed.slice(skip, skip + limit);

  return {
    success: true,
    total: history.length,
    hasMore: skip + limit < history.length,
    claims: paginated.map(c => ({
      age: util.formatDuration(util.now() - c.timestamp),
      sol: (c.totalLamports / 1e9).toFixed(4)
    }))
  };
}

/**
 * Get pending creator fee transfers (deployer only)
 * Shows failed transfers that are awaiting retry
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @returns {Object} Pending transfers list
 */
function getPendingCreatorTransfers(inputs) {
  const caller = inputs.from;  // Auto-injected

  // Check deployer (fail fast)
  if (caller !== state.deployer) {
    throw new Error("Only deployer can view pending creator transfers");
  }

  const pendingEntries = Object.entries(state.pendingCreatorTransfers || {});
  const now = util.now();

  const pending = pendingEntries.map(([mint, data]) => {
    const tokenData = Object.values(state.launchedTokens).find(t => t.mint === mint);
    return {
      mint: util.shortenAddress(mint, 4, 4),
      fullMint: mint,
      symbol: tokenData?.symbol || 'Unknown',
      recipient: util.shortenAddress(data.recipient, 4, 4),
      amountSOL: (data.amount / 1e9).toFixed(6),
      amountLamports: data.amount,
      attempts: data.attempts,
      failedAge: util.formatDuration(now - data.failedAt),
      lastAttemptAge: data.lastAttempt ? util.formatDuration(now - data.lastAttempt) : 'N/A'
    };
  });

  // Calculate totals
  const totalPendingLamports = pendingEntries.reduce((sum, [_, data]) => sum + data.amount, 0);

  return {
    success: true,
    count: pending.length,
    totalPendingSOL: (totalPendingLamports / 1e9).toFixed(6),
    transfers: pending
  };
}

/**
 * Get wallets that need funding to claim fees
 * These wallets have insufficient SOL to pay for claim transactions
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @returns {Object} List of wallets needing funding
 */
function getWalletsNeedingFunding(inputs) {
  const caller = inputs.from;  // Auto-injected

  // Check deployer (fail fast)
  if (caller !== state.deployer) {
    throw new Error("Only deployer can view wallets needing funding");
  }

  const entries = Object.entries(state.walletsNeedingFunding || {});
  const now = util.now();

  const wallets = entries.map(([mint, data]) => ({
    mint: util.shortenAddress(mint, 4, 4),
    fullMint: mint,
    symbol: data.symbol,
    wallet: data.wallet,
    balanceSOL: data.balance.toFixed(6),
    needsSOL: (0.001 - data.balance).toFixed(6),
    lastCheckedAge: util.formatDuration(now - data.lastChecked)
  }));

  return {
    success: true,
    count: wallets.length,
    minRequired: "0.001 SOL",
    wallets,
    note: wallets.length > 0
      ? "Send at least 0.001 SOL to each wallet address to enable fee claiming"
      : "All wallets have sufficient SOL for claiming"
  };
}

/**
 * Get active tokens with their automation status
 *
 * @param {Object} inputs - Function inputs
 * @param {number} [inputs.offset] - Offset for pagination (returns 2 per call)
 * @returns {Object} Tokens list with pool info
 */
function getAutomatedTokens(inputs) {
  const offset = inputs.offset || 0;

  const allEntries = Object.entries(state.launchedTokens);
  const paginated = allEntries.slice(offset, offset + 2);

  const tokens = paginated.map(([_creatorWallet, tokenData]) => {
    const mint = tokenData.mint;
    const lPool = (state.lotteryPools[mint]?.pool || 0) / 1e9;
    const bPool = (state.buybackPools[mint] || 0) / 1e9;
    const stats = state.tokenStats[mint] || {};

    return {
      s: tokenData.symbol,
      m: mint,                        // full mint for links
      p: tokenData.platform || 'pump', // platform: 'pump' or 'bonk'
      lp: lPool.toFixed(3),           // lottery pool
      bp: bPool.toFixed(3),           // buyback pool
      lr: lPool >= state.thresholds.lotteryTrigger / 1e9,
      br: bPool >= state.thresholds.buybackTrigger / 1e9,
      pm: !!tokenData.privateMode,    // private mode launch
      t: {  // lifetime totals (SOL)
        f: ((stats.totalFees || 0) / 1e9).toFixed(3),
        c: ((stats.totalCreator || 0) / 1e9).toFixed(3),
        l: ((stats.totalLottery || 0) / 1e9).toFixed(3),
        b: ((stats.totalBuyback || 0) / 1e9).toFixed(3)
      }
    };
  });

  return {
    success: true,
    total: allEntries.length,
    hasMore: offset + 2 < allEntries.length,
    tokens
  };
}

/**
 * Get lottery history for a token (last 2 lotteries stored)
 *
 * @param {Object} inputs - Function inputs
 * @param {string} inputs.mintAddress - Token mint address
 * @param {number} [inputs.offset] - Offset for pagination
 * @returns {Object} Lottery history
 */
function getLotteryHistory(inputs) {
  const { mintAddress, offset } = inputs;
  const limit = 2;  // Max 2 items stored internally
  const skip = offset || 0;

  const history = state.lotteryHistory[mintAddress] || [];
  const reversed = history.slice().reverse();
  const paginated = reversed.slice(skip, skip + limit);

  return {
    success: true,
    total: history.length,
    hasMore: skip + limit < history.length,
    lotteries: paginated.map(l => ({
      age: util.formatDuration(util.now() - l.timestamp),
      winner: util.shortenAddress(l.winner, 4, 4),
      sol: l.prizeSOL.toFixed(4)
    }))
  };
}

/**
 * Get buyback history for a token (last 2 buybacks stored)
 *
 * @param {Object} inputs - Function inputs
 * @param {string} inputs.mintAddress - Token mint address
 * @param {number} [inputs.offset] - Offset for pagination
 * @returns {Object} Buyback history
 */
function getBuybackHistory(inputs) {
  const { mintAddress, offset } = inputs;
  const limit = 2;  // Max 2 items stored internally
  const skip = offset || 0;

  const history = state.buybackHistory[mintAddress] || [];
  const reversed = history.slice().reverse();
  const paginated = reversed.slice(skip, skip + limit);

  return {
    success: true,
    total: history.length,
    hasMore: skip + limit < history.length,
    buybacks: paginated.map(b => ({
      age: util.formatDuration(util.now() - b.timestamp),
      sol: b.solSpent.toFixed(4),
      burned: b.tokensBurned
    }))
  };
}

/**
 * Get the Av Points leaderboard (paginated)
 *
 * @param {Object} inputs - Function inputs
 * @param {number} [inputs.offset] - Offset for pagination (default 0)
 * @param {number} [inputs.limit] - Number of entries (default 5, max 10)
 * @returns {Object} Leaderboard
 */
function getAvPointsLeaderboard(inputs) {
  const offset = inputs.offset || 0;
  const limit = Math.min(inputs.limit || 5, 10);

  const allHolders = Object.entries(state.avPoints || {})
    .filter(([_, data]) => data.points > 0)
    .sort((a, b) => b[1].points - a[1].points);

  const paginated = allHolders.slice(offset, offset + limit);

  const leaderboard = paginated.map(([wallet, data], index) => {
    const tokenData = state.launchedTokens[wallet];
    return {
      r: offset + index + 1,  // rank
      w: util.shortenAddress(wallet, 4, 4),
      p: data.points,
      t: tokenData ? tokenData.symbol : null
    };
  });

  return {
    success: true,
    total: allHolders.length,
    hasMore: offset + limit < allHolders.length,
    lb: leaderboard
  };
}

/**
 * Get tokens for explore page (compact, respects ~500 byte limit)
 * Returns 3 tokens per page with essential display fields
 *
 * @param {Object} inputs - Function inputs
 * @param {number} [inputs.offset] - Offset for pagination (default 0)
 * @returns {Object} Tokens list with display fields
 */
function getExploreTokens(inputs) {
  const offset = inputs.offset || 0;
  const limit = 3;  // Fixed small batch to stay under byte limit

  // Get all tokens sorted by launch date (newest first)
  const allTokens = Object.values(state.launchedTokens)
    .sort((a, b) => b.launchedAt - a.launchedAt);

  const paginated = allTokens.slice(offset, offset + limit);

  const tokens = paginated.map(tokenData => {
    const mint = tokenData.mint;
    const dist = state.feeDistribution[mint] || {};

    return {
      n: tokenData.name,                    // name
      s: tokenData.symbol,                  // symbol
      m: mint,                              // mint address (use for image lookup via getTokenByMint)
      p: tokenData.platform || 'pump',      // platform: 'pump' or 'bonk'
      pm: !!tokenData.privateMode,          // private mode launch
      f: {                                  // fee distribution
        b: dist.buybackBurn || 0,
        c: dist.creator || 0,
        l: dist.lottery || 0
      }
    };
  });

  return {
    success: true,
    total: allTokens.length,
    hasMore: offset + limit < allTokens.length,
    tokens
  };
}

// =============================================================================
// TELEGRAM PUBLISHER BOT (cmd_* pattern)
// =============================================================================

/**
 * Show bot info and available commands
 */
function cmd_start(inputs) {
  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `*Avina Publisher Bot*

This bot broadcasts token activity from the Avina platform.

*Broadcast Commands:*
/subscribe - Subscribe to all broadcasts
/unsubscribe - Unsubscribe from broadcasts
/filters - View your subscription settings
/status - View broadcast statistics

*Info Commands:*
/x - Follow us on X
/ca - Contract address
/telegram - Join our Telegram
/website - Visit our website

_Powered by ProofNetwork_`,
    parseMode: 'Markdown'
  };
}

/**
 * Follow us on X
 */
function cmd_x(inputs) {
  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `🐦 *Follow Avina on X*\n\nhttps://x.com/avinafun`,
    parseMode: 'Markdown'
  };
}

/**
 * Contract address
 */
function cmd_ca(inputs) {
  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `📋 *Avina Contract Address*\n\n\`A4Yevf3KZvCNmst2vTPczCk8UEjqqYp7EPnvxv8EEB8a\``,
    parseMode: 'Markdown'
  };
}

/**
 * Join our Telegram
 */
function cmd_telegram(inputs) {
  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `💬 <b>Join Avina Telegram</b>\n\nhttps://t.me/+dAcZQz_pGKc3ZDg5`,
    parseMode: 'HTML'
  };
}

/**
 * Visit our website
 */
function cmd_website(inputs) {
  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `🌐 *Avina Website*\n\nhttps://avina.fun`,
    parseMode: 'Markdown'
  };
}

/**
 * Handle non-command messages (called by Telegram service)
 */
function handleMessage(inputs) {
  // No response to regular messages
  return null;
}

/**
 * Subscribe to broadcasts, optionally filter by token (admin only)
 */
async function cmd_subscribe(inputs) {
  // Check if user is admin (auto-detects anonymous admins)
  const isAdmin = await telegram.isAdmin(inputs.chatId, inputs.userId);
  if (!isAdmin) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: '❌ Only admins can manage broadcast subscriptions.'
    };
  }

  // Initialize broadcastSubscriptions if missing (migration support)
  if (!state.broadcastSubscriptions) {
    state.broadcastSubscriptions = {};
  }

  const chatIdStr = String(inputs.chatId);
  const filter = inputs.commandArgs?.trim();  // e.g., "$SYMBOL" or "mintAddress"

  // No filter = subscribe to all
  if (!filter) {
    state.broadcastSubscriptions[chatIdStr] = {
      all: true,
      subscribedAt: util.now()
    };

    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `🎉 *Subscribed to All!*

This chat will receive all broadcasts:
• 🚀 New token launches
• 🔥 Token burns
• 🎰 Moonshot lottery winners

_Use /subscribe $SYMBOL to filter specific tokens_`,
      parseMode: 'Markdown'
    };
  }

  // Filter provided - find the token
  const symbolClean = filter.replace(/^\$/, '').toUpperCase();
  let foundMint = null;
  let foundSymbol = null;

  // Search by symbol or mint address
  for (const [wallet, tokenData] of Object.entries(state.launchedTokens)) {
    if (tokenData.symbol?.toUpperCase() === symbolClean) {
      foundMint = tokenData.mint;
      foundSymbol = tokenData.symbol;
      break;
    }
    if (tokenData.mint === filter) {
      foundMint = tokenData.mint;
      foundSymbol = tokenData.symbol;
      break;
    }
  }

  if (!foundMint) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `❌ Token not found: \`${filter}\`\n\n_Try /subscribe $SYMBOL or the full mint address_`,
      parseMode: 'Markdown'
    };
  }

  // Get or create subscription
  const existing = state.broadcastSubscriptions[chatIdStr] || { all: false, tokens: [], symbols: [], subscribedAt: util.now() };

  // If currently subscribed to all, switch to filtered
  if (existing.all) {
    existing.all = false;
    existing.tokens = [foundMint];
    existing.symbols = [foundSymbol];
  } else {
    // Add to existing filters
    if (!existing.tokens) existing.tokens = [];
    if (!existing.symbols) existing.symbols = [];

    if (!existing.tokens.includes(foundMint)) {
      existing.tokens.push(foundMint);
      existing.symbols.push(foundSymbol);
    }
  }

  state.broadcastSubscriptions[chatIdStr] = existing;

  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `✅ *Subscribed to $${foundSymbol}!*

This chat will receive broadcasts for:
${existing.symbols.map(s => `• $${s}`).join('\n')}

_Use /subscribe to get all broadcasts, or /filters to view settings_`,
    parseMode: 'Markdown'
  };
}

/**
 * Unsubscribe from all or specific token (admin only)
 */
async function cmd_unsubscribe(inputs) {
  // Check if user is admin
  const isAdmin = await telegram.isAdmin(inputs.chatId, inputs.userId);
  if (!isAdmin) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: '❌ Only admins can manage broadcast subscriptions.'
    };
  }

  // Initialize broadcastSubscriptions if missing (migration support)
  if (!state.broadcastSubscriptions) {
    state.broadcastSubscriptions = {};
  }

  const chatIdStr = String(inputs.chatId);
  const filter = inputs.commandArgs?.trim();

  // Check if subscribed
  if (!state.broadcastSubscriptions[chatIdStr]) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: 'ℹ️ This chat is not subscribed to any broadcasts.'
    };
  }

  // No filter = unsubscribe from everything
  if (!filter) {
    delete state.broadcastSubscriptions[chatIdStr];
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: '👋 *Unsubscribed!*\n\nThis chat will no longer receive any Avina broadcasts.',
      parseMode: 'Markdown'
    };
  }

  // Filter provided - remove specific token
  const symbolClean = filter.replace(/^\$/, '').toUpperCase();
  const sub = state.broadcastSubscriptions[chatIdStr];

  // If subscribed to all, can't remove specific token
  if (sub.all) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `ℹ️ You're subscribed to *all* broadcasts.\n\n_Use /unsubscribe to remove completely, then /subscribe $SYMBOL to add specific tokens._`,
      parseMode: 'Markdown'
    };
  }

  // Find and remove the token
  const symbolIndex = sub.symbols?.findIndex(s => s.toUpperCase() === symbolClean) ?? -1;

  if (symbolIndex === -1) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `❌ Not subscribed to \`${filter}\`\n\n_Use /filters to see your subscriptions_`,
      parseMode: 'Markdown'
    };
  }

  // Remove from both arrays
  sub.tokens.splice(symbolIndex, 1);
  sub.symbols.splice(symbolIndex, 1);

  // If no tokens left, remove subscription entirely
  if (sub.tokens.length === 0) {
    delete state.broadcastSubscriptions[chatIdStr];
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `👋 *Removed $${symbolClean}*\n\nNo more subscriptions - use /subscribe to add more.`,
      parseMode: 'Markdown'
    };
  }

  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `✅ *Removed $${symbolClean}*\n\nStill subscribed to:\n${sub.symbols.map(s => `• $${s}`).join('\n')}`,
    parseMode: 'Markdown'
  };
}

/**
 * Subscribe to moonshot (lottery) broadcasts (admin only)
 * Note: Chats subscribed to general broadcasts receive moonshots by default
 */
async function cmd_moonshot_subscribe(inputs) {
  // Check if user is admin (auto-detects anonymous admins)
  const isAdmin = await telegram.isAdmin(inputs.chatId, inputs.userId);
  if (!isAdmin) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: '⛔ Only group admins can subscribe to moonshot broadcasts.',
      parseMode: 'Markdown'
    };
  }

  // Initialize moonshotSubscriptions if missing (migration support)
  if (!state.moonshotSubscriptions) {
    state.moonshotSubscriptions = {};
  }

  const chatIdStr = String(inputs.chatId);
  const currentSub = state.moonshotSubscriptions[chatIdStr];
  const hasGeneralSub = (state.broadcastSubscriptions || {})[chatIdStr]?.all;

  // Check if already receiving moonshots (either explicitly or via general sub)
  if (currentSub?.subscribed !== false && (currentSub || hasGeneralSub)) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: '✅ *Already Subscribed*\n\nThis chat is already receiving moonshot broadcasts.\n\nUse /moonshot\\_unsubscribe to stop.',
      parseMode: 'Markdown'
    };
  }

  // Subscribe (or re-enable if previously opted out)
  state.moonshotSubscriptions[chatIdStr] = {
    subscribed: true,
    subscribedAt: util.now()
  };

  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: '🎰 *Moonshot Subscribed!*\n\nThis chat will now receive moonshot (lottery) winner broadcasts.\n\nUse /moonshot\\_unsubscribe to stop.',
    parseMode: 'Markdown'
  };
}

/**
 * Unsubscribe from moonshot (lottery) broadcasts (admin only)
 */
async function cmd_moonshot_unsubscribe(inputs) {
  // Check if user is admin
  const isAdmin = await telegram.isAdmin(inputs.chatId, inputs.userId);
  if (!isAdmin) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: '⛔ Only group admins can unsubscribe from moonshot broadcasts.',
      parseMode: 'Markdown'
    };
  }

  // Initialize moonshotSubscriptions if missing (migration support)
  if (!state.moonshotSubscriptions) {
    state.moonshotSubscriptions = {};
  }

  const chatIdStr = String(inputs.chatId);
  const currentSub = state.moonshotSubscriptions[chatIdStr];
  const hasGeneralSub = (state.broadcastSubscriptions || {})[chatIdStr]?.all;

  // Check if currently receiving moonshots
  const isReceivingMoonshots = currentSub?.subscribed !== false && (currentSub || hasGeneralSub);

  if (!isReceivingMoonshots) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: '📭 *Not Subscribed*\n\nThis chat is not receiving moonshot broadcasts.\n\nUse /moonshot\\_subscribe to start receiving them.',
      parseMode: 'Markdown'
    };
  }

  // Explicitly opt out (subscribed: false prevents receiving even with general sub)
  state.moonshotSubscriptions[chatIdStr] = {
    subscribed: false,
    unsubscribedAt: util.now()
  };

  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: '👋 *Moonshot Unsubscribed*\n\nThis chat will no longer receive moonshot broadcasts.\n\nUse /moonshot\\_subscribe to re-subscribe.',
    parseMode: 'Markdown'
  };
}

/**
 * Test moonshot broadcast format (deployer only)
 * Returns the message that would be sent without actually broadcasting
 */
function cmd_test_moonshot(inputs) {
  // Mock data for testing
  const symbol = 'TESTCOIN';
  const mint = 'TeSt1234MiNtAdDrEsS5678AbCdEfGhIjKlMnOpQrSt';
  const winner = 'AbCdEfGh1234567890XyZaBcDeFgHiJkLmNoPqRsTuVw';
  const prizeSOL = 0.1234;
  const holdersCount = 500;
  const signature = 'test_signature_example_12345';

  // Shorten winner address for display
  const shortWinner = winner.slice(0, 4) + '...' + winner.slice(-4);

  // Build Solscan URLs
  const txUrl = `https://solscan.io/tx/${signature}`;
  const walletUrl = `https://solscan.io/account/${winner}`;

  // Animated custom emoji
  const celebrationEmoji = '<tg-emoji emoji-id="5208541126583136130">🎉</tg-emoji>';

  // Build message with HTML formatting and animated emojis
  // <code> tags make mint clickable/copyable in Telegram
  const message = `${celebrationEmoji} <b>MOONSHOT WINNER</b> ${celebrationEmoji}

<b>${symbol}</b>
<code>${mint}</code>
🏆 Winner: <code>${shortWinner}</code>
💰 Prize: <b>${prizeSOL.toFixed(4)} SOL</b>
👥 Selected from ${holdersCount.toLocaleString()} top holders
🎲 VRF Verified Random

<i>Powered by Avina on ProofNetwork</i>`;

  // Build inline keyboard
  const replyMarkup = {
    inline_keyboard: [[
      { text: '🔍 View Transaction', url: txUrl },
      { text: '👤 Winner Wallet', url: walletUrl }
    ]]
  };

  // Return the message to this chat only (not broadcast)
  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: message,
    parseMode: 'HTML',
    replyMarkup
  };
}

/**
 * Subscribe to CTO/governance broadcasts (admin only)
 * Usage: /governance_subscribe - subscribe to all governance events
 * Usage: /governance_subscribe $SYMBOL - subscribe to specific token governance
 */
async function cmd_governance_subscribe(inputs) {
  // Check if user is admin
  const isAdmin = await telegram.isAdmin(inputs.chatId, inputs.userId);
  if (!isAdmin) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: '❌ Only admins can manage governance subscriptions.'
    };
  }

  // Initialize governanceSubscriptions if missing
  if (!state.governanceSubscriptions) {
    state.governanceSubscriptions = {};
  }

  const chatIdStr = String(inputs.chatId);
  const filter = inputs.commandArgs?.trim();

  // No filter = subscribe to all governance events
  if (!filter) {
    state.governanceSubscriptions[chatIdStr] = {
      all: true,
      tokens: [],
      symbols: [],
      subscribedAt: util.now()
    };
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `✅ *Subscribed to ALL Governance Events!*

This chat will receive:
• 🗳️ CTO Votes
• ✊ CTO Initiations/Joins
• ✅ CTO Passed notifications
• 🎉 CTO Executed notifications

Use \`/governance_unsubscribe\` to stop`,
      parseMode: 'Markdown'
    };
  }

  // Look up the token by symbol or mint
  let foundMint = null;
  let foundSymbol = null;

  // Clean up filter (remove $ if present)
  const cleanFilter = filter.replace(/^\$/, '').toUpperCase();

  // Check by symbol first
  for (const [wallet, token] of Object.entries(state.launchedTokens || {})) {
    if (token.symbol?.toUpperCase() === cleanFilter) {
      foundMint = token.mintAddress;
      foundSymbol = token.symbol;
      break;
    }
  }

  // Try by mint address if not found
  if (!foundMint && state.tokensByMint?.[filter]) {
    foundMint = filter;
    const creatorWallet = state.tokensByMint[filter];
    foundSymbol = state.launchedTokens[creatorWallet]?.symbol || 'UNKNOWN';
  }

  if (!foundMint) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `❌ Token not found: \`${filter}\`\n\nTry \`/governance_subscribe $SYMBOL\` or the full mint address`,
      parseMode: 'Markdown'
    };
  }

  // Get or create subscription
  const existing = state.governanceSubscriptions[chatIdStr] || { all: false, tokens: [], symbols: [], subscribedAt: util.now() };

  // If currently subscribed to all, switch to filtered
  if (existing.all) {
    existing.all = false;
    existing.tokens = [foundMint];
    existing.symbols = [foundSymbol];
  } else {
    // Add to existing filters
    if (!existing.tokens) existing.tokens = [];
    if (!existing.symbols) existing.symbols = [];

    if (!existing.tokens.includes(foundMint)) {
      existing.tokens.push(foundMint);
      existing.symbols.push(foundSymbol);
    }
  }

  state.governanceSubscriptions[chatIdStr] = existing;

  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `✅ *Subscribed to $${foundSymbol} Governance!*

This chat will receive governance events for:
${existing.symbols.map(s => `• $${s}`).join('\n')}

Use \`/governance_subscribe\` for all tokens, or \`/filters\` to view settings`,
    parseMode: 'Markdown'
  };
}

/**
 * Unsubscribe from governance broadcasts (admin only)
 * Usage: /governance_unsubscribe - unsubscribe from all
 * Usage: /governance_unsubscribe $SYMBOL - unsubscribe from specific token
 */
async function cmd_governance_unsubscribe(inputs) {
  // Check if user is admin
  const isAdmin = await telegram.isAdmin(inputs.chatId, inputs.userId);
  if (!isAdmin) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: '❌ Only admins can manage governance subscriptions.'
    };
  }

  // Initialize governanceSubscriptions if missing
  if (!state.governanceSubscriptions) {
    state.governanceSubscriptions = {};
  }

  const chatIdStr = String(inputs.chatId);
  const filter = inputs.commandArgs?.trim();

  // Check if subscribed
  if (!state.governanceSubscriptions[chatIdStr]) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: 'ℹ️ This chat is not subscribed to any governance broadcasts.'
    };
  }

  // No filter = unsubscribe from everything
  if (!filter) {
    delete state.governanceSubscriptions[chatIdStr];
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `✅ *Unsubscribed from all governance broadcasts.*\n\nUse \`/governance_subscribe\` to re-subscribe.`,
      parseMode: 'Markdown'
    };
  }

  // Unsubscribe from specific token
  const sub = state.governanceSubscriptions[chatIdStr];

  // If subscribed to all, can't unsubscribe from specific
  if (sub.all) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `ℹ️ You're subscribed to *all* governance events.\n\nUse \`/governance_unsubscribe\` to remove completely, then \`/governance_subscribe $SYMBOL\` to add specific tokens.`,
      parseMode: 'Markdown'
    };
  }

  // Clean up filter
  const cleanFilter = filter.replace(/^\$/, '').toUpperCase();

  // Find and remove the token
  const symbolIdx = sub.symbols?.findIndex(s => s.toUpperCase() === cleanFilter);
  if (symbolIdx === -1 || symbolIdx === undefined) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `❌ Not subscribed to governance for: \`${filter}\``,
      parseMode: 'Markdown'
    };
  }

  // Remove from both arrays
  const removedSymbol = sub.symbols.splice(symbolIdx, 1)[0];
  sub.tokens.splice(symbolIdx, 1);

  // If no tokens left, remove subscription entirely
  if (sub.tokens.length === 0) {
    delete state.governanceSubscriptions[chatIdStr];
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `✅ *Unsubscribed from $${removedSymbol} governance.*\n\nNo governance subscriptions remaining.`,
      parseMode: 'Markdown'
    };
  }

  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `✅ *Unsubscribed from $${removedSymbol} governance.*\n\nStill subscribed to:\n${sub.symbols.map(s => `• $${s}`).join('\n')}`,
    parseMode: 'Markdown'
  };
}

/**
 * View current subscription filters
 */
function cmd_filters(inputs) {
  const chatIdStr = String(inputs.chatId);
  const sub = (state.broadcastSubscriptions || {})[chatIdStr];
  const moonshotSub = (state.moonshotSubscriptions || {})[chatIdStr];
  const govSub = (state.governanceSubscriptions || {})[chatIdStr];

  // Check moonshot status
  const moonshotOptedOut = moonshotSub?.subscribed === false;
  const moonshotExplicitlyIn = moonshotSub?.subscribed === true;
  const getMoonshotStatus = (hasGeneralAll) => {
    if (moonshotOptedOut) return '❌ Opted out';
    if (moonshotExplicitlyIn) return '✅ Subscribed';
    if (hasGeneralAll) return '✅ Via general sub';
    return '❌ Not subscribed';
  };

  // Check governance status
  const getGovernanceStatus = () => {
    if (!govSub) return '❌ Not subscribed';
    if (govSub.all) return '✅ All tokens';
    if (govSub.symbols?.length > 0) return `✅ ${govSub.symbols.map(s => `$${s}`).join(', ')}`;
    return '❌ Not subscribed';
  };

  if (!sub) {
    const moonshotStatus = getMoonshotStatus(false);
    const govStatus = getGovernanceStatus();
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `📭 *Subscription Status*\n\n*General:* Not subscribed\n*Moonshots:* ${moonshotStatus}\n*Governance (CTO):* ${govStatus}\n\nUse /subscribe for all broadcasts\nUse /moonshot\\_subscribe for lottery wins\nUse /governance\\_subscribe for CTO events`,
      parseMode: 'Markdown'
    };
  }

  if (sub.all) {
    const moonshotStatus = getMoonshotStatus(true);
    const govStatus = getGovernanceStatus();
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `📬 *Subscription: ALL*\n\nThis chat receives:\n• 🚀 Launches\n• 🔥 Burns\n\n*Moonshots:* ${moonshotStatus}\n*Governance (CTO):* ${govStatus}`,
      parseMode: 'Markdown'
    };
  }

  const tokenList = sub.symbols?.length > 0
    ? sub.symbols.map(s => `• $${s}`).join('\n')
    : 'No tokens configured';
  const moonshotStatus = getMoonshotStatus(false);
  const govStatus = getGovernanceStatus();

  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `🎯 *Filtered Subscription*\n\nReceiving broadcasts for:\n${tokenList}\n\n*Moonshots:* ${moonshotStatus}\n*Governance (CTO):* ${govStatus}`,
    parseMode: 'Markdown'
  };
}

/**
 * View broadcast statistics
 */
function cmd_status(inputs) {
  const subs = state.broadcastSubscriptions || {};
  const subCount = Object.keys(subs).length;
  const allSubCount = Object.values(subs).filter(s => s.all).length;
  const filteredSubCount = subCount - allSubCount;
  const broadcastsEnabled = state.telegramBroadcastsEnabled !== false;

  // Governance stats
  const govSubs = state.governanceSubscriptions || {};
  const govSubCount = Object.keys(govSubs).length;
  const govAllCount = Object.values(govSubs).filter(s => s.all).length;
  const govFilteredCount = govSubCount - govAllCount;

  // Moonshot stats
  const moonshotSubs = state.moonshotSubscriptions || {};
  const moonshotCount = Object.keys(moonshotSubs).filter(chatId => moonshotSubs[chatId]?.subscribed !== false).length;

  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `*Telegram Broadcast Status*

Broadcasts: ${broadcastsEnabled ? '✅ Enabled' : '❌ Disabled'}

*General (Launches/Burns):* ${subCount} chats
├ All broadcasts: ${allSubCount}
└ Filtered: ${filteredSubCount}

*Governance (CTO):* ${govSubCount} chats
├ All tokens: ${govAllCount}
└ Filtered: ${govFilteredCount}

*Moonshots:* ${moonshotCount} chats`,
    parseMode: 'Markdown'
  };
}

/**
 * Check CTO status for a token by mint address
 * Usage: /cto <mint_address>
 */
function cmd_cto(inputs) {
  const mintAddress = inputs.commandArgs?.trim();

  // Check if mint address provided
  if (!mintAddress) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `📋 *CTO Status Check*

Usage: \`/cto <mint_address>\`

Example:
\`/cto A4Yevf3KZvCNmst2vTPczCk8UEjqqYp7EPnvxv8EEB8a\`

This shows the current CTO (Community Takeover) proposal status for any Avina token.`,
      parseMode: 'Markdown'
    };
  }

  // Check if token exists on platform
  const creatorWallet = state.tokensByMint?.[mintAddress];
  if (!creatorWallet) {
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `❌ *Token Not Found*

\`${mintAddress.slice(0, 8)}...${mintAddress.slice(-8)}\`

This token was not launched on Avina.`,
      parseMode: 'Markdown'
    };
  }

  const tokenData = state.launchedTokens[creatorWallet];
  const proposal = state.ctoProposals?.[mintAddress];

  // No CTO proposal
  if (!proposal) {
    const dist = state.feeDistribution[mintAddress] || {};
    return {
      action: 'sendMessage',
      chatId: inputs.chatId,
      text: `📋 *${tokenData.symbol} - No CTO*

\`${mintAddress}\`

*Current Distribution:*
🔥 Burn: ${dist.buybackBurn || 0}%
👤 Creator: ${dist.creator || 0}%
⭐ Moonshot: ${dist.lottery || 0}%

No active CTO proposal for this token.
Token holders can start one with initiateCTO.`,
      parseMode: 'Markdown'
    };
  }

  // Determine effective status (check expiration)
  let effectiveStatus = proposal.status;
  let failedReason = proposal.failedReason || null;

  if (proposal.status === 'initiating' && util.now() > proposal.initiationExpiresAt) {
    effectiveStatus = 'failed';
    failedReason = 'Initiation expired';
  }
  if (proposal.status === 'active' && proposal.expiresAt && util.now() > proposal.expiresAt) {
    effectiveStatus = 'failed';
    failedReason = 'Voting expired';
  }

  // Status emoji mapping
  const statusEmoji = {
    'initiating': '🟡',
    'active': '🟢',
    'passed': '✅',
    'executed': '🎉',
    'failed': '❌'
  };

  // Build status-specific details
  let details = '';
  const dist = proposal.newDistribution || {};

  if (effectiveStatus === 'initiating') {
    const percentInitiated = ((proposal.totalInitiatorSupply / proposal.totalSupply) * 100).toFixed(2);
    const timeRemaining = util.formatDuration(proposal.initiationExpiresAt - util.now());
    details = `*Initiation Phase*
📊 Progress: ${percentInitiated}% of ${state.ctoConfig?.initiationThresholdPercent || 5}%
👥 Initiators: ${Object.keys(proposal.initiators || {}).length}
⏰ Time left: ${timeRemaining}`;
  } else if (effectiveStatus === 'active') {
    const percentVoted = ((proposal.totalVotedSupply / proposal.totalSupply) * 100).toFixed(2);
    const timeRemaining = util.formatDuration(proposal.expiresAt - util.now());
    details = `*Voting Active*
📊 Votes: ${percentVoted}% of ${state.ctoConfig?.requiredSupplyPercent || 30}% needed
👥 Voters: ${Object.keys(proposal.votes || {}).length}
⏰ Time left: ${timeRemaining}`;
  } else if (effectiveStatus === 'passed') {
    const percentVoted = ((proposal.totalVotedSupply / proposal.totalSupply) * 100).toFixed(2);
    details = `*Passed - Awaiting Execution*
📊 Final vote: ${percentVoted}%
👥 Voters: ${Object.keys(proposal.votes || {}).length}
🛠️ Anyone can call executeCTO`;
  } else if (effectiveStatus === 'executed') {
    const percentVoted = ((proposal.totalVotedSupply / proposal.totalSupply) * 100).toFixed(2);
    details = `*Executed*
📊 Final vote: ${percentVoted}%
👥 Voters: ${Object.keys(proposal.votes || {}).length}
✅ Changes applied`;
  } else if (effectiveStatus === 'failed') {
    details = `*Failed*
❌ Reason: ${failedReason || 'Unknown'}`;
  }

  // Build proposed changes
  const proposedChanges = `*Proposed Distribution:*
🔥 Burn: ${dist.buybackBurn || 0}%
👤 Creator: ${dist.creator || 0}%
⭐ Moonshot: ${dist.lottery || 0}%`;

  // Creator change if proposed
  let creatorChange = '';
  if (proposal.newCreatorRecipient) {
    const shortAddr = proposal.newCreatorRecipient.slice(0, 4) + '...' + proposal.newCreatorRecipient.slice(-4);
    creatorChange = `\n\n👤 *New Fee Recipient:* \`${shortAddr}\``;
  }

  return {
    action: 'sendMessage',
    chatId: inputs.chatId,
    text: `${statusEmoji[effectiveStatus] || '❓'} *${tokenData.symbol} - CTO Status*

\`${mintAddress}\`

${details}

${proposedChanges}${creatorChange}`,
    parseMode: 'Markdown'
  };
}

/**
 * Toggle Telegram broadcasts (deployer only)
 *
 * @param {Object} inputs - Function inputs (from is auto-injected)
 * @param {boolean} inputs.enabled - Whether broadcasts should be enabled
 * @param {string} [inputs.message] - Challenge message
 * @param {string} [inputs.signature] - Wallet signature
 * @returns {Object} Result
 */
function toggleBroadcasts(inputs) {
  const { enabled, message, signature } = inputs;
  const caller = inputs.from;

  // Only deployer can toggle broadcasts
  if (caller !== state.deployer) {
    throw new Error("Only deployer can toggle Telegram broadcasts");
  }

  // Validate enabled parameter
  if (typeof enabled !== 'boolean') {
    throw new Error("enabled must be true or false");
  }

  // No signature - generate challenge
  if (!signature) {
    const timestamp = Date.now();
    return {
      success: true,
      requiresSignature: true,
      message: `avina:toggleBroadcasts:${caller}:${enabled}:${timestamp}`,
      expiresIn: "5 minutes"
    };
  }

  // Verify signature
  if (!message) {
    throw new Error("Message is required with signature");
  }

  const verification = verify.verifyTimeBoundSignature(message, signature, caller, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || "Signature verification failed");
  }

  state.telegramBroadcastsEnabled = enabled;

  return {
    success: true,
    broadcastsEnabled: state.telegramBroadcastsEnabled,
    message: state.telegramBroadcastsEnabled
      ? "Telegram broadcasts are now ENABLED"
      : "Telegram broadcasts are now DISABLED"
  };
}

/**
 * Get Telegram bot status
 *
 * @param {Object} inputs - Function inputs (unused)
 * @returns {Object} Bot status and subscribed chats
 */
function getTelegramStatus(_inputs) {
  const subs = state.broadcastSubscriptions || {};
  const subCount = Object.keys(subs).length;
  const allSubCount = Object.values(subs).filter(s => s.all).length;

  return {
    success: true,
    broadcastsEnabled: state.telegramBroadcastsEnabled !== false,
    subscribedChats: subCount,
    allSubscriptions: allSubCount,
    filteredSubscriptions: subCount - allSubCount,
    stats: {
      totalTokensLaunched: state.stats?.totalTokensLaunched || 0,
      totalFeesSOL: ((state.stats?.totalFeesDistributed || 0) / 1e9).toFixed(4)
    }
  };
}

/**
 * Helper: Format percentage with appropriate precision
 * Shows more decimals for small values, "<0.0001%" for very tiny amounts
 * @internal
 */
function formatPercent(value) {
  if (value === 0) return '0%';
  if (value < 0.0001) return '<0.0001%';
  if (value < 0.01) return value.toFixed(4) + '%';
  if (value < 1) return value.toFixed(3) + '%';
  return value.toFixed(2) + '%';
}

/**
 * Helper: Get chat IDs that should receive broadcast for a specific token
 * @internal
 */
function getTargetChatsForToken(mint, symbol) {
  const targets = [];
  for (const [chatId, sub] of Object.entries(state.broadcastSubscriptions || {})) {
    if (sub.all) {
      targets.push(chatId);
    } else if (sub.tokens?.includes(mint) || sub.symbols?.includes(symbol)) {
      targets.push(chatId);
    }
  }
  return targets;
}

/**
 * Helper: Get all chat IDs that receive all broadcasts (for launches)
 * @internal
 */
function getAllBroadcastChats() {
  return Object.entries(state.broadcastSubscriptions || {})
    .filter(([_, sub]) => sub.all)
    .map(([chatId]) => chatId);
}

/**
 * Helper: Get all chat IDs subscribed to moonshot broadcasts
 * By default, includes all general broadcast subscribers unless they explicitly unsubscribed
 * @internal
 */
function getMoonshotSubscribedChats() {
  const moonshotSubs = state.moonshotSubscriptions || {};
  const broadcastSubs = state.broadcastSubscriptions || {};

  // Get explicitly subscribed chats
  const explicitlySubscribed = new Set(Object.keys(moonshotSubs).filter(chatId => moonshotSubs[chatId]?.subscribed !== false));

  // Get general broadcast subscribers (with all: true) who haven't explicitly unsubscribed
  for (const [chatId, sub] of Object.entries(broadcastSubs)) {
    if (sub.all && moonshotSubs[chatId]?.subscribed !== false) {
      explicitlySubscribed.add(chatId);
    }
  }

  return Array.from(explicitlySubscribed);
}

/**
 * Helper: Get chat IDs that should receive governance broadcasts for a specific token
 * @internal
 */
function getTargetChatsForGovernance(mint, symbol) {
  const targets = [];
  for (const [chatId, sub] of Object.entries(state.governanceSubscriptions || {})) {
    if (sub.all) {
      targets.push(chatId);
    } else if (sub.tokens?.includes(mint) || sub.symbols?.includes(symbol)) {
      targets.push(chatId);
    }
  }
  return targets;
}

/**
 * Broadcast a token launch to subscribed chats
 * New launches only go to "all" subscribers (since no one can filter for a new token yet)
 *
 * @internal
 * @param {Object} tokenData - Token launch data
 */
async function broadcastLaunch(tokenData) {
  // Default to enabled if not explicitly set (for pre-existing contracts)
  const broadcastsEnabled = state.telegramBroadcastsEnabled !== false;
  console.log(`[Avina] broadcastLaunch called, broadcastsEnabled=${broadcastsEnabled}`);
  if (!broadcastsEnabled) {
    console.log('[Avina] Broadcasts disabled, skipping');
    return;
  }

  // New launches only go to "all" subscribers
  const targetChats = getAllBroadcastChats();
  console.log(`[Avina] Target chats for broadcast: ${JSON.stringify(targetChats)}, subscriptions: ${JSON.stringify(state.broadcastSubscriptions)}`);
  if (targetChats.length === 0) {
    console.log('[Avina] No target chats, skipping broadcast');
    return;
  }

  const { name, symbol, mint, imageUrl, platform, feeDistribution } = tokenData;
  const dist = feeDistribution || {};

  // Build platform URL and badge
  const platformUrl = platform === 'bonk'
    ? `https://bonk.fun/token/${mint}`
    : `https://pump.fun/${mint}`;
  const platformBadge = platform === 'bonk' ? '🐕 Bonk' : '💊 Pump';

  // Build compact message matching the Avina UI style
  // Mint in backticks makes it clickable/copyable in Telegram
  const message = `🚀 *NEW COIN LAUNCHED*

*${name}*  ${platformBadge}
$${symbol}
\`${mint}\`

🔥 Burn *${dist.buybackBurn || 0}%*  ·  👤 Creator *${dist.creator || 0}%*
⭐ Moonshot *${dist.lottery || 0}%* — Random rewards to top 100 holders`;

  // Build inline keyboard with platform-themed button
  const buttonText = platform === 'bonk' ? '🐕 View on Bonk' : '💊 View on Pump';
  const replyMarkup = {
    inline_keyboard: [[
      { text: buttonText, url: platformUrl }
    ]]
  };

  // Platform logos as fallback when no token image
  const platformLogo = platform === 'bonk'
    ? 'https://avina.fun/bonk_fun.png'
    : 'https://avina.fun/pump.png';

  // Use token image, or fall back to platform logo
  const photoUrl = imageUrl || platformLogo;

  // Broadcast to filtered chat list
  try {
    await telegram.broadcastPhoto(photoUrl, {
      chatIds: targetChats,
      caption: message,
      parseMode: 'Markdown',
      replyMarkup
    });
  } catch (err) {
    // Fallback to text-only broadcast if photo fails
    await telegram.broadcast(message, {
      chatIds: targetChats,
      parseMode: 'Markdown',
      replyMarkup
    }).catch(() => null);
  }
}

/**
 * Broadcast a token burn to subscribed chats (filtered by token)
 * Called internally after successful buyback+burn in runAutomation
 *
 * @internal
 * @param {Object} burnData - Burn data
 */
async function broadcastBurn(burnData) {
  // Default to enabled if not explicitly set (for pre-existing contracts)
  if (state.telegramBroadcastsEnabled === false) return;

  const { symbol, mint, tokensBurned, signature } = burnData;

  // Get chats that want this token's broadcasts
  const targetChats = getTargetChatsForToken(mint, symbol);
  if (targetChats.length === 0) return;

  // Build Solscan URL for the burn transaction
  const solscanUrl = `https://solscan.io/tx/${signature}`;

  // Build message
  const message = `🔥 *TOKEN BURN*

*${symbol}*
Burned: ${tokensBurned.toLocaleString()} tokens

_Powered by Avina on ProofNetwork_`;

  // Build inline keyboard with Solscan link
  const replyMarkup = {
    inline_keyboard: [[
      { text: '🔍 View on Solscan', url: solscanUrl }
    ]]
  };

  // Broadcast to filtered chat list
  await telegram.broadcast(message, {
    chatIds: targetChats,
    parseMode: 'Markdown',
    replyMarkup
  }).catch(() => null);
}

/**
 * Broadcast Moonshot (lottery) win to subscribed chats
 * Uses Telegram animated custom emojis via HTML parse mode
 */
async function broadcastMoonshot(moonshotData) {
  // Default to enabled if not explicitly set (for pre-existing contracts)
  if (state.telegramBroadcastsEnabled === false) return;

  const { symbol, mint, winner, prizeSOL, holdersCount, signature } = moonshotData;

  // Get chats subscribed to moonshot broadcasts
  const targetChats = getMoonshotSubscribedChats();
  if (targetChats.length === 0) return;

  // Shorten winner address for display
  const shortWinner = winner.slice(0, 4) + '...' + winner.slice(-4);

  // Build Solscan URLs
  const txUrl = signature ? `https://solscan.io/tx/${signature}` : null;
  const walletUrl = `https://solscan.io/account/${winner}`;

  // Animated custom emoji IDs (Telegram premium animated emojis)
  // Format: <tg-emoji emoji-id="ID">fallback</tg-emoji>
  // Find IDs by forwarding animated emoji to @RawDataBot
  const celebrationEmoji = '<tg-emoji emoji-id="5208541126583136130">🎉</tg-emoji>';

  // Build message with HTML formatting and animated emojis
  // <code> tags make mint clickable/copyable in Telegram
  const message = `${celebrationEmoji} <b>MOONSHOT WINNER</b> ${celebrationEmoji}

<b>${symbol}</b>
<code>${mint}</code>
🏆 Winner: <code>${shortWinner}</code>
💰 Prize: <b>${prizeSOL.toFixed(4)} SOL</b>
👥 Selected from ${holdersCount.toLocaleString()} top holders
🎲 VRF Verified Random

<i>Powered by Avina on ProofNetwork</i>`;

  // Build inline keyboard
  const buttons = [];
  if (txUrl) {
    buttons.push({ text: '🔍 View Transaction', url: txUrl });
  }
  buttons.push({ text: '👤 Winner Wallet', url: walletUrl });

  const replyMarkup = {
    inline_keyboard: [buttons]
  };

  // Broadcast to filtered chat list (HTML mode for custom emojis)
  await telegram.broadcast(message, {
    chatIds: targetChats,
    parseMode: 'HTML',
    replyMarkup
  }).catch(() => null);
}

/**
 * Broadcast CTO vote to subscribed chats
 * Called when someone votes on a CTO proposal
 *
 * @internal
 * @param {Object} voteData - Vote data
 */
async function broadcastCTOVote(voteData) {
  if (state.telegramBroadcastsEnabled === false) return;

  const { symbol, mint, voter, voteWeight, percentVoted, required, totalVoters } = voteData;

  // Get chats subscribed to governance for this token
  const targetChats = getTargetChatsForGovernance(mint, symbol);
  if (targetChats.length === 0) return;

  // Shorten voter address
  const shortVoter = voter.slice(0, 4) + '...' + voter.slice(-4);

  // Voting emoji
  const voteEmoji = '<tg-emoji emoji-id="5368324170671202286">🗳️</tg-emoji>';

  // Build message
  const message = `${voteEmoji} <b>CTO VOTE</b>

<b>${symbol}</b>
<code>${mint}</code>

👤 Voter: <code>${shortVoter}</code>
⚖️ Weight: <b>${voteWeight}%</b>
📊 Progress: <b>${percentVoted}%</b> of ${required}% needed
👥 Total voters: ${totalVoters}

<i>Community Takeover in progress</i>`;

  // Build inline keyboard
  const replyMarkup = {
    inline_keyboard: [[
      { text: '🗳️ Vote', url: `https://avina.fun/governance?mint=${mint}` }
    ]]
  };

  await telegram.broadcast(message, {
    chatIds: targetChats,
    parseMode: 'HTML',
    replyMarkup
  }).catch(() => null);
}

/**
 * Broadcast CTO join to subscribed chats
 * Called when someone joins a CTO initiation
 *
 * @internal
 * @param {Object} joinData - Join data
 */
async function broadcastCTOJoin(joinData) {
  if (state.telegramBroadcastsEnabled === false) return;

  const { symbol, mint, joiner, weight, percentInitiated, required, initiatorCount, thresholdMet } = joinData;

  // Get chats subscribed to governance for this token
  const targetChats = getTargetChatsForGovernance(mint, symbol);
  if (targetChats.length === 0) return;

  // Shorten joiner address
  const shortJoiner = joiner.slice(0, 4) + '...' + joiner.slice(-4);

  // Join emoji
  const joinEmoji = '<tg-emoji emoji-id="5368324170671202286">✊</tg-emoji>';

  // Build message
  let message = `${joinEmoji} <b>CTO INITIATION</b>

<b>${symbol}</b>
<code>${mint}</code>

👤 Joined: <code>${shortJoiner}</code>
⚖️ Weight: <b>${weight}</b>
📊 Progress: <b>${percentInitiated}%</b> of ${required}% to activate
👥 Initiators: ${initiatorCount}`;

  if (thresholdMet) {
    message += `\n\n🚀 <b>THRESHOLD MET!</b> CTO is now active for voting!`;
  } else {
    message += `\n\n<i>Gathering support for Community Takeover</i>`;
  }

  // Build inline keyboard
  const replyMarkup = {
    inline_keyboard: [[
      { text: '✊ Join CTO', url: `https://avina.fun/governance?mint=${mint}` }
    ]]
  };

  await telegram.broadcast(message, {
    chatIds: targetChats,
    parseMode: 'HTML',
    replyMarkup
  }).catch(() => null);
}

/**
 * Broadcast CTO passed to subscribed chats
 * Called when a CTO reaches the required vote threshold
 *
 * @internal
 * @param {Object} passedData - CTO passed data
 */
async function broadcastCTOPassed(passedData) {
  if (state.telegramBroadcastsEnabled === false) return;

  const { symbol, mint, percentVoted, totalVoters, newDistribution, newCreatorAddress } = passedData;

  // Get chats subscribed to governance for this token
  const targetChats = getTargetChatsForGovernance(mint, symbol);
  if (targetChats.length === 0) return;

  // Success emoji
  const successEmoji = '<tg-emoji emoji-id="5368324170671202286">✅</tg-emoji>';

  // Build distribution change text
  const distText = `🔥 Burn: ${newDistribution.buybackBurn}%  ·  👤 Creator: ${newDistribution.creator}%  ·  ⭐ Moonshot: ${newDistribution.lottery}%`;

  // Build message
  let message = `${successEmoji} <b>CTO PASSED!</b> ${successEmoji}

<b>${symbol}</b>
<code>${mint}</code>

📊 Final vote: <b>${percentVoted}%</b>
👥 Total voters: ${totalVoters}

<b>New Distribution:</b>
${distText}`;

  if (newCreatorAddress) {
    const shortAddr = newCreatorAddress.slice(0, 4) + '...' + newCreatorAddress.slice(-4);
    message += `\n\n👤 New fee recipient: <code>${shortAddr}</code>`;
  }

  message += `\n\n<i>Call executeCTO to apply changes</i>`;

  // Build inline keyboard
  const replyMarkup = {
    inline_keyboard: [[
      { text: '✅ Execute CTO', url: `https://avina.fun/governance?mint=${mint}` }
    ]]
  };

  await telegram.broadcast(message, {
    chatIds: targetChats,
    parseMode: 'HTML',
    replyMarkup
  }).catch(() => null);
}

/**
 * Broadcast CTO executed to subscribed chats
 * Called when a passed CTO is executed and changes applied
 *
 * @internal
 * @param {Object} executedData - CTO execution data
 */
async function broadcastCTOExecuted(executedData) {
  if (state.telegramBroadcastsEnabled === false) return;

  const { symbol, mint, oldDistribution, newDistribution, newCreatorAddress, executedBy } = executedData;

  // Get chats subscribed to governance for this token
  const targetChats = getTargetChatsForGovernance(mint, symbol);
  if (targetChats.length === 0) return;

  // Celebration emoji
  const celebrationEmoji = '<tg-emoji emoji-id="5208541126583136130">🎉</tg-emoji>';

  // Shorten executor address
  const shortExecutor = executedBy.slice(0, 4) + '...' + executedBy.slice(-4);

  // Build message
  let message = `${celebrationEmoji} <b>CTO EXECUTED!</b> ${celebrationEmoji}

<b>${symbol}</b>
<code>${mint}</code>

<b>Old Distribution:</b>
🔥 ${oldDistribution.buybackBurn}%  ·  👤 ${oldDistribution.creator}%  ·  ⭐ ${oldDistribution.lottery}%

<b>New Distribution:</b>
🔥 ${newDistribution.buybackBurn}%  ·  👤 ${newDistribution.creator}%  ·  ⭐ ${newDistribution.lottery}%`;

  if (newCreatorAddress) {
    const shortAddr = newCreatorAddress.slice(0, 4) + '...' + newCreatorAddress.slice(-4);
    message += `\n\n👤 Fee recipient changed to: <code>${shortAddr}</code>`;
  }

  message += `\n\n🛠️ Executed by: <code>${shortExecutor}</code>`;
  message += `\n\n<i>Powered by Avina on ProofNetwork</i>`;

  // Build inline keyboard
  const replyMarkup = {
    inline_keyboard: [[
      { text: '🗳️ Governance', url: `https://avina.fun/governance?mint=${mint}` }
    ]]
  };

  await telegram.broadcast(message, {
    chatIds: targetChats,
    parseMode: 'HTML',
    replyMarkup
  }).catch(() => null);
}

// ============================================
// XFEED - Community X/Twitter Feed
// ============================================

/**
 * Nominate an X/Twitter account for the community feed
 * Requires 3 nominations from different wallets to approve
 * @param {Object} inputs - Function inputs
 * @param {string} inputs.handle - X handle (without @)
 * @param {string} inputs.walletAddress - Nominator's wallet or unique identifier (e.g. Telegram userId)
 * @returns {Object} Nomination result
 */
async function nominateXAccount(inputs) {
  const { handle, walletAddress } = inputs;

  if (!handle || typeof handle !== 'string') {
    throw new Error('X handle is required');
  }

  if (!walletAddress) {
    throw new Error('Wallet address or user identifier is required');
  }

  // Clean handle (remove @ if present)
  const cleanHandle = handle.replace(/^@/, '').toLowerCase();

  // Use XFeed API
  const result = await xfeed.nominate(cleanHandle, walletAddress);

  return result;
}

/**
 * Get aggregated tweets from all approved X accounts
 * @param {Object} inputs - Function inputs
 * @param {number} [inputs.limit=50] - Max tweets to return
 * @param {number} [inputs.offset=0] - Offset for pagination
 * @returns {Object} Feed with tweets
 */
async function getXFeed(inputs) {
  const limit = Math.min(inputs.limit || 50, 100);
  const offset = inputs.offset || 0;

  const feed = await xfeed.getFeed(limit, offset);
  return feed;
}

/**
 * Get list of approved and pending X accounts
 * @param {Object} inputs - Function inputs
 * @returns {Object} Accounts data
 */
async function getXFeedAccounts(inputs) {
  const approved = await xfeed.getApprovedAccounts();
  const nominations = await xfeed.getNominations();

  return {
    success: true,
    approved,
    pending: nominations,
    approvedCount: Object.keys(approved).length,
    pendingCount: Object.keys(nominations).length
  };
}

/**
 * Get XFeed statistics and settings
 * @param {Object} inputs - Function inputs
 * @returns {Object} Stats
 */
async function getXFeedStats(inputs) {
  const stats = await xfeed.getStats();
  return stats;
}

/**
 * Refresh tweets from approved accounts
 * Rate limited to prevent API abuse
 * @param {Object} inputs - Function inputs
 * @returns {Object} Refresh result
 */
async function refreshXFeed(inputs) {
  const result = await xfeed.refreshFeed();
  return result;
}

/**
 * Remove an X account from the feed (deployer only)
 * @param {Object} inputs - Function inputs
 * @param {string} inputs.handle - X handle to remove
 * @param {string} inputs.walletAddress - Admin wallet
 * @param {string} inputs.message - Timestamped message
 * @param {string} inputs.signature - Wallet signature
 * @returns {Object} Removal result
 */
async function removeXAccount(inputs) {
  const { handle, walletAddress, message, signature } = inputs;

  // Only deployer can remove accounts
  if (walletAddress !== state.deployer) {
    throw new Error('Only deployer can remove accounts');
  }

  // Verify signature
  const verification = verify.verifyTimeBoundSignature(message, signature, walletAddress, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || 'Signature verification failed');
  }

  const cleanHandle = handle.replace(/^@/, '').toLowerCase();
  const result = await xfeed.removeAccount(cleanHandle);

  return result;
}

/**
 * Update XFeed settings (deployer only)
 * @param {Object} inputs - Function inputs
 * @param {string} inputs.walletAddress - Admin wallet
 * @param {string} inputs.message - Timestamped message
 * @param {string} inputs.signature - Wallet signature
 * @param {Object} inputs.settings - New settings
 * @returns {Object} Update result
 */
async function updateXFeedSettings(inputs) {
  const { walletAddress, message, signature, settings } = inputs;

  // Only deployer can update settings
  if (walletAddress !== state.deployer) {
    throw new Error('Only deployer can update settings');
  }

  // Verify signature
  const verification = verify.verifyTimeBoundSignature(message, signature, walletAddress, 5);
  if (!verification?.success) {
    throw new Error(verification?.error || 'Signature verification failed');
  }

  const result = await xfeed.updateSettings(settings);
  return result;
}

// ============================================
// XFEED TELEGRAM COMMANDS
// ============================================

/**
 * Nominate X account via Telegram
 * Usage: /xnominate @handle
 */
async function cmd_xnominate(inputs) {
  const { chatId, commandArgs, userId } = inputs;

  if (!commandArgs || !commandArgs.trim()) {
    return {
      action: 'sendMessage',
      chatId,
      text: '*Usage:* /xnominate @handle\n\nNominate an X/Twitter account to be added to the community feed. Accounts need 3 nominations to be approved.',
      parseMode: 'Markdown'
    };
  }

  const handle = commandArgs.trim().replace(/^@/, '').toLowerCase();

  try {
    // Use Telegram userId as the nominator identifier
    const nominatorId = `tg:${userId}`;
    const result = await xfeed.nominate(handle, nominatorId);

    if (result.status === 'approved' && !result.success) {
      // Already was approved before this nomination
      return {
        action: 'sendMessage',
        chatId,
        text: `@${handle} is already approved in the community feed.`,
        parseMode: 'Markdown'
      };
    }

    if (result.status === 'already_nominated') {
      return {
        action: 'sendMessage',
        chatId,
        text: `You already nominated @${handle}.\n\nCurrent nominations: ${result.nominationCount} (${result.remaining || '?'} more needed)`,
        parseMode: 'Markdown'
      };
    }

    if (result.status === 'approved' && result.success) {
      // Just got approved with this nomination
      return {
        action: 'sendMessage',
        chatId,
        text: `@${handle} has been approved! (${result.nominationCount} nominations)\n\nTheir tweets will now appear in the community feed.`,
        parseMode: 'Markdown'
      };
    }

    // Pending nomination
    return {
      action: 'sendMessage',
      chatId,
      text: `Nominated @${handle}\n\nNominations: ${result.nominationCount} (${result.remaining} more needed)`,
      parseMode: 'Markdown'
    };
  } catch (error) {
    return {
      action: 'sendMessage',
      chatId,
      text: `Failed to nominate: ${error.message}`,
      parseMode: 'Markdown'
    };
  }
}

/**
 * View recent tweets from community feed
 * Usage: /xfeed [count]
 */
async function cmd_xfeed(inputs) {
  const { chatId, commandArgs } = inputs;

  const limit = Math.min(parseInt(commandArgs) || 5, 10);

  try {
    const feed = await xfeed.getFeed(limit, 0);

    if (!feed.tweets || feed.tweets.length === 0) {
      return {
        action: 'sendMessage',
        chatId,
        text: '*Avina XFeed*\n\nNo tweets yet. Nominate X accounts to build the community feed!\n\nUse /xnominate @handle to nominate.',
        parseMode: 'Markdown'
      };
    }

    const actions = [];

    // Header message
    actions.push({
      action: 'sendMessage',
      chatId,
      text: `*Avina XFeed* (${feed.tweets.length} tweets from ${feed.approvedAccountsCount || 0} accounts)`,
      parseMode: 'Markdown'
    });

    // Send each tweet
    for (const tweet of feed.tweets) {
      const date = new Date(tweet.createdAt).toLocaleDateString();
      const likes = tweet.metrics?.likes || tweet.likeCount || 0;
      const retweets = tweet.metrics?.retweets || tweet.retweetCount || 0;

      const caption = `*@${tweet.authorHandle}* (${date})\n\n${tweet.text}\n\n❤️ ${likes}  🔄 ${retweets}`;

      // Check if tweet has images
      const photoMedia = tweet.media?.find(m => m.type === 'photo' && m.url);

      if (photoMedia && photoMedia.url) {
        // Send as photo with caption
        actions.push({
          action: 'sendPhoto',
          chatId,
          photo: photoMedia.url,
          caption: caption.length > 1024 ? caption.substring(0, 1021) + '...' : caption,
          parseMode: 'Markdown'
        });
      } else {
        // Send as text message
        actions.push({
          action: 'sendMessage',
          chatId,
          text: caption,
          parseMode: 'Markdown'
        });
      }
    }

    return {
      action: 'multiple',
      actions
    };
  } catch (error) {
    return {
      action: 'sendMessage',
      chatId,
      text: `*XFeed Error*\n\n${error.message}`,
      parseMode: 'Markdown'
    };
  }
}

/**
 * List approved X accounts
 * Usage: /xaccounts
 */
async function cmd_xaccounts(inputs) {
  const { chatId } = inputs;

  try {
    const approved = await xfeed.getApprovedAccounts();

    if (!approved || approved.length === 0) {
      return {
        action: 'sendMessage',
        chatId,
        text: '*Approved XFeed Accounts*\n\nNo accounts approved yet. Use /xnominate @handle to nominate accounts (3 nominations required).',
        parseMode: 'Markdown'
      };
    }

    let text = `*Approved XFeed Accounts* (${approved.length})\n\n`;

    for (const account of approved.slice(0, 20)) {
      text += `@${account.handle || account.xUsername || 'unknown'}`;
      if (account.xFollowers) {
        text += ` (${account.xFollowers.toLocaleString()} followers)`;
      }
      text += '\n';
    }

    if (approved.length > 20) {
      text += `\n_...and ${approved.length - 20} more_`;
    }

    // Get pending nominations
    const nominations = await xfeed.getNominations();
    const pendingCount = nominations?.length || 0;
    if (pendingCount > 0) {
      const pendingList = nominations.slice(0, 5).map(n => `@${n.handle} (${n.nominationCount}/${n.nominationCount + n.remaining})`).join(', ');
      text += `\n\n_${pendingCount} pending: ${pendingList}_`;
    }

    return {
      action: 'sendMessage',
      chatId,
      text,
      parseMode: 'Markdown',
      replyMarkup: {
        inline_keyboard: [[
          { text: 'Manage XFeed', url: 'https://avina.fun/xfeed' }
        ]]
      }
    };
  } catch (error) {
    return {
      action: 'sendMessage',
      chatId,
      text: `*XFeed Error*\n\n${error.message}`,
      parseMode: 'Markdown'
    };
  }
}
