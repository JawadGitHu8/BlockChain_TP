const WhitelistRegistry = artifacts.require("WhitelistRegistry");
const TantiemeToken = artifacts.require("TantiemeToken");
const AGVoting = artifacts.require("AGVoting");

module.exports = async function (deployer, network, accounts) {
  const syndic = accounts[0];

  // 1. Déploiement du registre avec le syndic initial
  await deployer.deploy(WhitelistRegistry, syndic);
  const registry = await WhitelistRegistry.deployed();

  // 2. Déploiement du token ERC-20 lié au registre
  await deployer.deploy(TantiemeToken, registry.address);
  const token = await TantiemeToken.deployed();

  // 3. Déploiement du moteur de vote avec les infos de la copropriété
  await deployer.deploy(
      AGVoting,
      registry.address,
      token.address,
      "IMMAT-2026-001",
      "12 Rue de la Copropriete, 75001 Paris",
      "AG-2026-ORD"
  );
  const voting = await AGVoting.deployed();

  // 4. Autorisation du moteur de vote sur le token (obligatoire pour voter)
  await token.setVotingEngine(voting.address, { from: syndic });

  // 5. Le registre consulte le moteur pour figer la liste blanche pendant un vote
  await registry.setVotingEngine(voting.address, { from: syndic });
};