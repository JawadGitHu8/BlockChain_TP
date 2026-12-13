module.exports = {
  networks: {
    development: {
      host: "127.0.0.1",
      port: 7545, // 7545 pour Ganache GUI, 8545 pour ganache CLI
      network_id: "*",
    },
  },
  compilers: {
    solc: {
      version: "0.8.24",
      settings: {
        evmVersion: "paris",
        optimizer: {
          enabled: true,
          runs: 200,
        },
      },
    },
  },
};