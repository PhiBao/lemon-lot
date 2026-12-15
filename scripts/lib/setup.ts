import { Keypair, PublicKey, Connection } from "@solana/web3.js";
import { permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  BN,
  ER_VALIDATOR,
  EPHEMERAL_VAULT,
  MAGIC_PROGRAM,
  PERMISSION_PROGRAM,
  SYSTEM,
  makeProgram,
  poolPda,
  playerPda,
  seatPdas,
  tablePda,
} from "./client";

export const MEMBER_FLAGS = 1 | 2; // AUTHORITY | TX_LOGS

export async function createTable(
  connection: Connection,
  creator: Keypair,
  id: BN,
  authorities: PublicKey[],
  isHuman: number[],
): Promise<{ table: PublicKey; seats: PublicKey[] }> {
  const program = makeProgram(connection, creator);
  const table = tablePda(id);
  const seats = seatPdas(id);
  await program.methods
    .createTable(id, authorities, isHuman)
    .signers([creator])
    .accounts({
      creator: creator.publicKey,
      pool: poolPda(),
      player: playerPda(creator.publicKey),
      table,
      seat0: seats[0],
      seat1: seats[1],
      seat2: seats[2],
      seat3: seats[3],
      systemProgram: SYSTEM,
    })
    .rpc();
  return { table, seats };
}

export async function delegateAll(
  connection: Connection,
  payer: Keypair,
  id: BN,
  accounts: PublicKey[],
): Promise<string[]> {
  const program = makeProgram(connection, payer);
  const sigs: string[] = [];
  for (let type = 0; type < 5; type++) {
    const sig = await program.methods
      .delegateAccount(id, type)
      .accounts({ pda: accounts[type], payer: payer.publicKey, validator: ER_VALIDATOR })
      .rpc();
    sigs.push(sig);
  }
  return sigs;
}

export async function initPermissions(
  teeProgram: any,
  id: BN,
  table: PublicKey,
  seats: PublicKey[],
  authorities: PublicKey[],
  payer: Keypair,
): Promise<string[]> {
  const sigs: string[] = [];
  const accounts = [table, ...seats];
  for (let type = 0; type < 5; type++) {
    const addr = accounts[type];
    const members =
      type === 0 ? null : [{ flags: MEMBER_FLAGS, pubkey: authorities[type - 1] }];
    const sig = await teeProgram.methods
      .initPermission(id, type, members)
      .accounts({
        permissionedAccount: addr,
        permission: permissionPdaFromAccount(addr),
        authority: payer.publicKey,
        permissionProgram: PERMISSION_PROGRAM,
        ephemeralVault: EPHEMERAL_VAULT,
        magicProgram: MAGIC_PROGRAM,
      })
      .rpc();
    sigs.push(sig);
  }
  return sigs;
}
