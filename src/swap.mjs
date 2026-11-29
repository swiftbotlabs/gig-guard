// Shared terms of the two-agent task swap (examples/task-swap.mjs + examples/task-swap-worker.mjs).
// Payment = an EIP-3009 ReceiveWithAuthorization in Telegraph test USDC on Ethereum Sepolia whose nonce commits to the Telegraph
// check receipts that passed the work: nonce = keccak256(utf8(receipts.join(","))). Only the payee can redeem it, once.
import { keccak256, stringToBytes } from "viem";

export const SWAP_USDC = "0xcc194e1a843B658526D0D5C431f670028582Ae17"; // Telegraph test USDC, Ethereum Sepolia (EIP-3009, domain "USD Coin" v2)
export const SWAP_DOMAIN = { name: "USD Coin", version: "2", chainId: 11155111, verifyingContract: SWAP_USDC };
export const AUTH_TYPES = { ReceiveWithAuthorization: [
  { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] };
export const receiptNonce = (receipts) => {
  if (!Array.isArray(receipts) || !receipts.length) throw new Error("no receipts: nothing to commit the payment to");
  return keccak256(stringToBytes(receipts.join(",")));
};
