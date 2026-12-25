# BRRR

**Ethereum's money printer, live.** → https://beautyofhelin.github.io/brrr/

You know the "money printer go brrr" meme? This is the printer, and it runs on real events.

A press prints, a furnace burns, a portal moves money between chains. Every banknote that flies comes from a USDC or USDT event on Ethereum, read straight from the chain while you watch.

![The machine room on a computer screen](docs/computer.jpg)

<p>
  <img src="docs/phone.jpg" alt="The same room on a phone" width="260">
  <img src="docs/closeup.jpg" alt="Close-up of the press while it prints" width="520">
</p>

## What you're looking at

| In the room | What happened on chain |
| --- | --- |
| Press | New tokens were created (USDC `Mint`, USDT `Issue`) |
| Furnace | Tokens were destroyed (USDC `Burn`, USDT `Redeem`, USDT `DestroyedBlackFunds`) |
| Portal | USDC changed chains through Circle's CCTP or Gateway contracts |
| Ice blocks | An address was frozen |
| Towers at the back | The last 24 hours, one hour each |

## What you can do

- Replay the whole day in under a minute.
- Tap a banknote to see the amount, the block, the network fee and the Etherscan link.
- Tap a machine or a tower to see what went through it.
- Paste a block number or a transaction hash and look it up.
- Drag to look around, take a photo, turn the sound on, share a link to one transaction.

## One thing to keep in mind

"Printed" and "burned" are **gross** amounts. An issuer can print and burn through its own accounts, so a big number on its own doesn't tell you much about supply. What matters is the **net change**: everything added minus everything removed. The page shows that too.

## Where the data comes from

Public Ethereum nodes, straight from your browser: PublicNode first, with Tenderly, MEV Blocker, Flashbots and dRPC as backups. No API key, no server, no tracking.

If none of them answers, the page shows a saved hour of real events from `data/snapshot.json` and says so on screen.

## Don't trust the animation, check it

For each token:

```
supply before + printed + arrived − burned − destroyed − left = supply now
```

The page does this sum for you against the token contract's own `totalSupply`, down to the sixth decimal.

You can also run it yourself. This reads the same blocks from two different nodes, compares them event by event, then does the sum (needs Node.js; tested with version 24):

```
node scripts/verify.mjs
```

## Limits

- Only USDC and USDT, only on Ethereum.
- Amounts are token amounts. No market price is used.
- The chain shows tokens, not the dollars in the bank behind them.
- A company can move its own stock between chains. The chain can't always tell that apart from printing.
- Banknotes show size, not one note per dollar. Big amounts are squeezed so small ones stay visible.
- The newest blocks can still be reorganised. The page reads them again and corrects itself.
- Free public nodes can be slow or say no. Older blocks are sometimes not available.
- It's 3D. Slow phones get a lighter version, and without WebGL you get the numbers and the list.

## Run it on your computer

No build step, nothing to install. Any static file server works:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

Tests: `npm test`

Want to force the graphics level? Add `?q=low`, `?q=mid` or `?q=high` to the address.

## Licence

MIT, see [LICENSE](LICENSE). It uses [three.js](https://threejs.org) (MIT) and the Bricolage Grotesque and JetBrains Mono fonts (OFL); their licences are in `vendor/`.

Not affiliated with Circle, Tether or the Ethereum Foundation. Not financial advice.

Made by [@beautyofhelin](https://x.com/beautyofhelin).
