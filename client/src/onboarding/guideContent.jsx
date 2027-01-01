import { AdviceArt, DrillArt, LibraryArt, ScriptArt, WelcomeArt } from './GuideArt.jsx';

/**
 * Copy + targets for the guide. Steps follow pattern ② (one screen per core
 * feature), the tour follows pattern ⑤ (short bubbles anchored to the home
 * page controls, in the order the user meets them).
 */

export const GUIDE_STEPS = [
  {
    key: 'record',
    title: '对着稿子读一遍',
    body: '选好时长和场合，点开始，照着屏幕上的稿子读。读完立刻知道哪里会卡住。',
    Art: ScriptArt,
  },
  {
    key: 'report',
    title: '每条建议都说清三件事',
    body: '看到了什么、有什么影响、下一步怎么改。红色优先改，橙色值得改，绿色可以先放一放。',
    Art: AdviceArt,
  },
  {
    key: 'training',
    title: '每天练一个小点',
    body: '专业培训按你的问题排好微练习。练完看技能面板，哪里掌握、哪里该复习一目了然。',
    Art: DrillArt,
  },
  {
    key: 'library',
    title: '把好示范存进来',
    body: '视频库能存 B 站链接，也能放手机里的视频，练习时随时对照。',
    Art: LibraryArt,
  },
];

export const TOUR_STEPS = [
  {
    target: '[data-tour="script"]',
    title: '先放稿子',
    body: '把英文稿贴在这里，或直接写。底部会估算读一遍要多久。',
  },
  {
    target: '[data-tour="scene"]',
    title: '选个场合',
    body: '挑一个最接近的场合。上面的时长和紧张程度按实际调，建议会更准。',
  },
  {
    target: '[data-tour="camera"]',
    title: '镜头可以关',
    body: '关闭只录音；只拍头不评手势；半身·全身能看站位和手势。',
  },
  {
    target: '[data-tour="start"]',
    title: '从这里开始',
    body: '先选取景和看稿方式，再点「开始录音」才真正开始。',
  },
  {
    target: '[data-tour="tabbar"]',
    title: '其他都在底部',
    body: '诊断报告、专业培训、视频库都在这里。练完记得回来看看建议。',
  },
];

export { WelcomeArt };
