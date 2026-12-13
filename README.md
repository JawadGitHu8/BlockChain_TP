# AG de copropriété – vote on-chain (ERC-20 + Whitelist)

Mini-projet Blockchain : un smart contract d'assemblée générale où **1 jeton ERC-20 = 1 tantième**.
Pour voter, le copropriétaire dépose ses jetons sur le contrat ; à la clôture le résultat (PV) est figé et les jetons lui sont restitués.
Structure inspirée du TP Election (Truffle + Ganache + dApp dans `src/`), modernisée (OpenZeppelin v5, ethers v6).

## Architecture

| Fichier | Rôle |
|---|---|
| `contracts/WhitelistRegistry.sol` | `Ownable` + `AccessControl`. Whitelist + tantièmes, `SYNDIC_ROLE`, `COPROPRIETAIRE_ROLE`. Source unique des rôles. |
| `contracts/TantiemeToken.sol` | `ERC20` (0 décimale). Mint par le syndic (`distribute`), whitelist imposée dans `_update`. |
| `contracts/AGVoting.sol` | `ReentrancyGuard`. Résolutions, vote, clôture, restitution. Infos de la copropriété au constructeur. |
| `contracts/interfaces/` | `IWhitelistRegistry`, `ITantiemeToken`, `IVoteStatus` (découplage). |
| `contracts/mocks/ReentrantTokenMock.sol` | Mock de test pour l'attaque par réentrance. |

```
WhitelistRegistry ◀── lit rôles/whitelist ── TantiemeToken ◀── transferFrom/transfer ── AGVoting
      (owner = syndic)                         (mint, burn)                           (votes, PV, restitution)
```

### Ownership et rôles
- Le déployeur est `owner` de `WhitelistRegistry` et reçoit `DEFAULT_ADMIN_ROLE` + `SYNDIC_ROLE`.
- `transferOwnership(nouveauSyndic)` **transfère aussi les rôles** (passage de relais). `renounceOwnership` est désactivé.
- `COPROPRIETAIRE_ROLE` est attribué à l'inscription dans la whitelist et retiré au retrait.
- `grantRole`, `revokeRole` et `renounceRole` sont **désactivées** : les rôles découlent uniquement de la whitelist et de `transferOwnership`. Il n'existe donc jamais qu'un seul syndic.

### Cycle de vie d'une résolution
```
EnCours ──closeResolution──▶ Approuvée | Rejetée ──(tous les jetons restitués)──▶ Clôturée
```
1. `createResolution(titre)` (syndic).
2. `token.approve(voting, solde)` puis `vote(id, Pour|Contre|Abstention)` : tout le solde est déposé, un seul vote par adresse.
3. `closeResolution(id, batchSize)` (syndic) : le résultat est figé **avant** tout transfert, puis un lot de jetons est restitué (0 = 100 par défaut).
4. Reste à restituer : `processReturns(id, n)` (n'importe qui) ou `claimBack(id)` (le votant lui-même, pull pattern).

**Règle de majorité** : approuvée si `Pour > Contre`. Les abstentions ne comptent pas dans les suffrages exprimés, l'égalité est un rejet (majorité de l'article 24 de la loi de 1965). Pas de quorum dans cette version.

### Sécurité
- **Réentrance** : `nonReentrant` sur `vote`, `closeResolution`, `processReturns`, `claimBack` ; checks-effects-interactions (dépôt remis à zéro avant le transfert). Testé avec un faux token qui tente de rappeler le contrat.
- **Whitelist stricte** : `TantiemeToken._update` refuse tout destinataire hors whitelist (seul le contrat de vote peut recevoir en dépôt). Vaut pour `transfer`, `transferFrom` et `mint`.
- **Transferts limités au contrat de vote** : hors mint et burn, un jeton ne circule que vers le moteur de vote (dépôt) ou depuis lui (restitution). Un copropriétaire ne peut donc pas céder ses tantièmes à un autre et fausser le poids d'un vote (`TransferRestricted`).
- **Liste blanche figée pendant un vote** : tant qu'une résolution est ouverte (`AGVoting.openResolutions > 0`), l'inscription, le retrait et la distribution sont refusés (`VoteInProgress`). Un lot vendu en cours de scrutin ne peut donc pas voter deux fois.
- **Retrait avant restitution** : si un copropriétaire est retiré après la clôture mais avant d'avoir récupéré ses jetons (restitution par lots), ces jetons sont **détruits** (`TokensBurned`) ; `burnRemoved` détruit son solde libre.
- Distribution idempotente : un copropriétaire ne peut être crédité qu'une fois, à hauteur exacte de ses tantièmes.

### Optimisation gas
- Par résolution : `address[] voters` + `mapping(address => Deposit)` ; `Deposit` tient sur **un seul slot** (`uint128` + `uint8`), compteurs `uint128` empaquetés, `calldata` pour les paramètres.
- Restitution **bornée par lots** avec un curseur (`returnCursor`) : pas de boucle non bornée qui bloquerait la clôture.
- Mesure (Ganache, optimiseur 200) : `closeResolution` avec 30 votants ≈ **1,25 M gas, soit ~41 700 gas par votant** (transfert ERC-20 + événement). Le `batchSize` permet de rester sous la limite de bloc pour de grosses copropriétés.

## Installation et tests

Prérequis : Node 18+, Ganache (GUI sur le port 7545 comme dans le TP, ou `npx ganache -p 7545 -a 40`).

**Le plus simple sur Mac :** double-cliquer sur `lancer-demo.command`. Il installe les dépendances, lance Ganache, les tests, le déploiement, inscrit 4 copropriétaires de démo (`scripts/demo-setup.js`), affiche les clés à importer dans le portefeuille et ouvre l'interface.

À la main :

```bash
npm install
npx truffle test          # 39 tests ; avec -a 40 le test de gas mesure 30 votants
npx truffle migrate --reset
npm run dev               # dApp sur http://localhost:3000 (lite-server)
```

La migration déploie dans l'ordre registre → token → moteur de vote, puis relie le moteur au token (`setVotingEngine`, pour les dépôts) et au registre (`setVotingEngine`, pour figer la liste pendant un vote). `accounts[0]` est le syndic. Les copropriétaires s'inscrivent ensuite depuis l'espace syndic de l'interface (inscription + distribution).

### Démo (MetaMask ou Trust Wallet sur Ganache)
Au clic sur « Connecter le wallet », l'interface propose d'ajouter et de sélectionner le réseau « Ganache (local) » (Chain ID 1337). Elle décode aussi les refus du contrat quand le portefeuille ne les transmet pas (Trust Wallet), et vérifie les adresses saisies.
1. Importer dans MetaMask la clé du compte 0 (syndic) et des comptes 1 à 4 (copropriétaires), réseau `http://127.0.0.1:7545`.
2. Syndic : inscrire les comptes 1 à 4 (par exemple 300, 250, 250, 200 tantièmes) **avant** d'ouvrir une résolution.
3. Syndic : créer une résolution. Copropriétaires : voter (approve + vote enchaînés par l'interface).
4. Syndic : clôturer. Vérifier le PV, le statut et le retour des soldes.

### Déploiement Sepolia
Le réseau `sepolia` n'est plus déclaré dans `truffle-config.js` : il faut l'y rajouter (`@truffle/hdwallet-provider`, variables `MNEMONIC` et `RPC_URL`) avant de lancer :
```bash
export MNEMONIC="…" RPC_URL="https://sepolia.infura.io/v3/<clé>"
npm run migrate:sepolia
```
Adresses déployées (à compléter) :

| Contrat | Adresse |
|---|---|
| WhitelistRegistry | |
| TantiemeToken | |
| AGVoting | |

## Limites et évolutions
- Un copropriétaire n'a qu'un solde : tant qu'un vote est en cours, ses jetons sont verrouillés, donc les résolutions se votent **à la suite** (conforme à l'énoncé : jetons réutilisés pour la résolution suivante).
- Le vote est public sur la blockchain (pas de secret du vote).
- Pistes : procuration, quorum, PV stocké sur IPFS, indexeur d'événements (The Graph).
# BlockChain_TP
