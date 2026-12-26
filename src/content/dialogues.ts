import type { Seat } from '../game/types'
import type { DialogueEvent } from '../game/publicView'

// 每名角色按公开事件准备的短句；不包含任何暗子棋种或隐藏信息。
export const DIALOGUES: Record<Seat, Record<DialogueEvent, string[]>> = {
  0: {
    start: ['开局，先稳一手。', '阵势已成，慢慢来。', '先看清路数，再落子。'],
    capture: ['这一步，算到了。', '承让，纳下一子。', '局面，稍稍顺了些。'],
    captured: ['无妨，退一步再看。', '折了一子，阵脚还在。', '记下这一手，稳住。'],
    flagReveal: ['对面军旗已亮，缓步收紧。', '旗位已明，不必急躁。', '机会来了，仍需谨慎。'],
    teammateOut: ['队友先歇，我来守住。', '少一人，更要沉住气。', '阵线收一收，稳住。'],
    drawRequest: ['久持不下，不如和棋。', '势均力敌，可愿言和？', '再耗无益，握手如何？'],
    win: ['承让，这局多亏稳住了。', '胜负已分，下一局再会。', '侥幸得手，诸位承让。'],
    lose: ['这局是我算漏了。', '输得明白，下回再来。', '技不如人，甘拜下风。'],
  },
  1: {
    start: ['开局喽，看我走位。', '先动起来，别站桩。', '这局节奏，我来带。'],
    capture: ['拿下！走位没白费。', '嘿嘿，这步够快吧？', '收下一子，继续压上。'],
    captured: ['哎呀，被逮到了。', '没事，换个方向再来。', '亏了一子，得追回来。'],
    flagReveal: ['军旗亮啦，机会来了！', '看见旗了，冲一波。', '亮旗了，别让对面缓过来。'],
    teammateOut: ['队友出局？我得顶上！', '少个帮手，那就跑快点。', '别慌，我多走两路。'],
    drawRequest: ['僵住啦，要不和了？', '这么磨下去没意思，和吧。', '各退一步，握手言和？'],
    win: ['赢啦！这波走位值了。', '节奏在我这边，承让！', '漂亮，收工！'],
    lose: ['唔，下次我走快一点。', '输了输了，再来一局！', '这局被算住了，服气。'],
  },
  2: {
    start: ['开局，正面迎战。', '阵已摆好，放马过来。', '先立住阵脚，再图进取。'],
    capture: ['正面拿下，继续。', '这一步，不给退路。', '压上去，别松劲。'],
    captured: ['一子而已，无伤大局。', '想占便宜？没那么容易。', '记下这笔，稍后奉还。'],
    flagReveal: ['军旗露了，准备总攻。', '旗已亮，机会不容错过。', '对面露怯了，收紧包围。'],
    teammateOut: ['队友退场，我接着扛。', '少一人也不退半步。', '阵型收拢，稳住正面。'],
    drawRequest: ['要罢手？我还没打够。', '和棋？先问过我的阵地。', '久攻不下，和了也罢。'],
    win: ['硬仗打赢，痛快。', '这局，站稳了就是赢。', '承让，实力如此。'],
    lose: ['这局我认，来日再战。', '技高一筹，佩服。', '输在一步，记住了。'],
  },
  3: {
    start: ['先观察，不急着动。', '开局，记下每一步。', '静观其变，后发制人。'],
    capture: ['算准了，落子无悔。', '这一子，本就在局中。', '时机到了，收下。'],
    captured: ['无妨，还在计算之内。', '丢掉一子，换条线索。', '不慌，继续看。'],
    flagReveal: ['旗位已明，可以收网了。', '亮旗了，按计划推进。', '信息够了，慢慢收口。'],
    teammateOut: ['队友出局，计划要调。', '少一人，我更得算清。', '稳住，还有后手。'],
    drawRequest: ['局面均衡，不妨和棋。', '继续下去也是均势，和吧。', '各取一分，可好？'],
    win: ['算无遗策，承让。', '这局，按计划走完了。', '胜负已定，不必再下。'],
    lose: ['这局算错了，记下。', '对手更快一步，佩服。', '复盘之后，再来请教。'],
  },
}

const hashSeed = (text: string): number => {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export const pickDialogue = (
  seat: Seat,
  event: DialogueEvent,
  seed: string | number = '',
  lastText?: string | null,
): string => {
  const lines = DIALOGUES[seat][event]
  let index = hashSeed(`${seat}:${event}:${seed}`) % lines.length
  if (lines.length > 1 && lines[index] === lastText) {
    index = (index + 1) % lines.length
  }
  return lines[index]
}