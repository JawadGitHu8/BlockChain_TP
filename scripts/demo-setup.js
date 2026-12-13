// Inscrit les 4 copropriétaires de démo (comptes Ganache 1 à 4) et leur distribue leurs jetons.
// Usage : npx truffle exec scripts/demo-setup.js   (après truffle migrate, avant toute résolution)
const WhitelistRegistry = artifacts.require("WhitelistRegistry");
const TantiemeToken = artifacts.require("TantiemeToken");

module.exports = async (callback) => {
  try {
    const accounts = await web3.eth.getAccounts();
    const syndic = accounts[0];
    const owners = accounts.slice(1, 5);
    const parts = [300, 250, 250, 200];
    const registry = await WhitelistRegistry.deployed();
    const token = await TantiemeToken.deployed();
    await registry.addCoproprietaires(owners, parts, { from: syndic });
    await token.distribute(owners, { from: syndic });
    console.log("Syndic        : compte 0 " + syndic);
    for (let i = 0; i < owners.length; i++) {
      const bal = await token.balanceOf(owners[i]);
      console.log(`Copropriétaire: compte ${i + 1} ${owners[i]} -> ${bal} jetons`);
    }
  } catch (e) {
    console.error("Échec de l'inscription de démo :", e.message);
  }
  callback();
};
