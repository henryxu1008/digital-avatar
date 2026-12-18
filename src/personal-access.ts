import type {User} from './identity.ts';

// Personal workspaces belong to the signed-in person. Teaching and platform
// administration permissions remain separate from personal ownership.
export function isPersonalUser(user:User|undefined):user is User{
 return !!user&&user.status==='启用'&&(user.role==='学生端'||user.role==='教师端');
}
