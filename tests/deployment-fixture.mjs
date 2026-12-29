export const secret='synthetic-private-config-value-for-tests';
export const web={
 PLATFORM_ORIGIN:'https://school.test',SKILL_ALLOWED_ORIGIN:'https://school.test',
 SKILL_SESSION_SECRET:secret,SKILL_SESSION_ISSUER:'school',SKILL_SESSION_AUDIENCE:'avatar',
 SKILL_CONFIG_ENCRYPTION_KEY:secret,SKILL_REDIS_URL:'https://redis.test',SKILL_REDIS_TOKEN:secret,
 SKILL_EXECUTION_URL:'http://127.0.0.1:4315',TEACHING_DATABASE_URL:'postgresql://db.test/school'
};
