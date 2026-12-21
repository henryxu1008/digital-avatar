// Brand assets from @lobehub/icons-static-svg (MIT). Bundled locally by Vite.
import openai from '@lobehub/icons-static-svg/icons/openai.svg?inline';
import anthropic from '@lobehub/icons-static-svg/icons/anthropic.svg?inline';
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg?inline';
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg?inline';
import bailian from '@lobehub/icons-static-svg/icons/bailian-color.svg?inline';
import kimi from '@lobehub/icons-static-svg/icons/kimi-color.svg?inline';
import zhipu from '@lobehub/icons-static-svg/icons/zhipu-color.svg?inline';
import volcengine from '@lobehub/icons-static-svg/icons/volcengine-color.svg?inline';
import siliconcloud from '@lobehub/icons-static-svg/icons/siliconcloud-color.svg?inline';
import mistral from '@lobehub/icons-static-svg/icons/mistral-color.svg?inline';
import xai from '@lobehub/icons-static-svg/icons/xai.svg?inline';
import openrouter from '@lobehub/icons-static-svg/icons/openrouter.svg?inline';
import azureai from '@lobehub/icons-static-svg/icons/azureai-color.svg?inline';
import qwen from '@lobehub/icons-static-svg/icons/qwen-color.svg?inline';

export const providerLogos=new Map<string,string>([
 ['OpenAI',openai],
 ['Anthropic',anthropic],
 ['Google Gemini',gemini],
 ['DeepSeek',deepseek],
 ['阿里云百炼（北京）',bailian],
 ['阿里云百炼（新加坡）',bailian],
 ['月之暗面 Kimi',kimi],
 ['智谱 GLM',zhipu],
 ['火山方舟',volcengine],
 ['硅基流动',siliconcloud],
 ['Mistral',mistral],
 ['xAI',xai],
 ['OpenRouter',openrouter],
 ['Azure OpenAI',azureai],
 ['Qwen',qwen],
 ['GLM',zhipu],
]);
