/** Why a call to a node ends without an answer (EIP-1193). */
export const networkChanged = () => ({
  code: 4901,
  message:
    "Chain Disconnected: the network was changed before its node answered.",
});
export const connectionEnded = () => ({
  code: 4900,
  message: "Disconnected: the connection to the network's node has ended.",
});
