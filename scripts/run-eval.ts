/** Prints the offline evaluation for each account, computed from real feedback. */
import { connectDb, disconnectDb } from '../backend/src/config/db.js';
import { evaluateUser } from '../backend/src/modules/recommendations/evaluation.js';
import { User } from '../backend/src/modules/users/model.js';

await connectDb();
for (const { _id } of await User.find().select('_id').lean()) {
  console.log(`Account ${String(_id)}`);
  console.log(JSON.stringify(await evaluateUser(String(_id)), null, 2));
}
await disconnectDb();
