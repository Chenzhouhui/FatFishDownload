'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const LinkParse = require('../linkparse.js');

test('detectLink extracts URLs and bare IDs from share texts with Chinese copywriting', () => {
  const dyShare = LinkParse.detectLink('7.43 复制打开抖音，看看【大肥鱼的作品】 https://v.douyin.com/iYabcd12/ ，复制此链接！');
  assert.equal(dyShare.kind, 'douyin-short');
  assert.equal(dyShare.code, 'iYabcd12');

  const biliShare = LinkParse.detectLink('【超好看的视频】 https://b23.tv/abc123，快来围观');
  assert.equal(biliShare.kind, 'bilibili-short');
  assert.equal(biliShare.code, 'abc123');

  const bareBv = LinkParse.detectLink('分享给你 BV1xx411c7mD 看看');
  assert.equal(bareBv.kind, 'bilibili');
  assert.equal(bareBv.bvid, 'BV1xx411c7mD');

  const bareAv = LinkParse.detectLink('【AV170001】');
  assert.equal(bareAv.kind, 'bilibili');
  assert.equal(bareAv.aid, 170001);
});

test('detectLink recognizes douyin modal_id, note/slides, and bilibili /s/video/', () => {
  const discover = LinkParse.detectLink('https://www.douyin.com/discover?modal_id=7312345678901234567');
  assert.equal(discover.kind, 'douyin');
  assert.equal(discover.id, '7312345678901234567');
  assert.equal(discover.subKind, 'video');

  const userModal = LinkParse.detectLink('https://www.douyin.com/user/MS4wLjABAAAA?modal_id=7398765432109876543');
  assert.equal(userModal.kind, 'douyin');
  assert.equal(userModal.id, '7398765432109876543');

  const note = LinkParse.detectLink('https://www.douyin.com/note/7312345678901234567');
  assert.equal(note.kind, 'douyin');
  assert.equal(note.subKind, 'note');

  const biliS = LinkParse.detectLink('https://www.bilibili.com/s/video/BV1xx411c7mD?p=3');
  assert.equal(biliS.kind, 'bilibili');
  assert.equal(biliS.bvid, 'BV1xx411c7mD');
  assert.equal(biliS.page, 3);
});

test('biliParsePlayurl prefers standard AAC over Dolby/Hi-Res and puts non-PCDN CDN first', () => {
  const parsed = LinkParse.biliParsePlayurl({
    code: 0,
    data: {
      quality: 80,
      accept_quality: [80, 64],
      dash: {
        audio: [
          { id: 30250, codecs: 'ec-3', bandwidth: 500000, baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/dolby.m4s' },
          { id: 30251, codecs: 'fLaC', bandwidth: 1200000, baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/hires.m4s' },
          { id: 30280, codecs: 'mp4a.40.2', bandwidth: 192000, baseUrl: 'https://cn-gdgz-ct-01.mcdn.bilivideo.cn:486/aac.m4s', backupUrl: ['https://upos-sz-mirrorcos.bilivideo.com/aac.m4s'] }
        ],
        video: [
          {
            id: 80,
            width: 1920,
            height: 1080,
            codecs: 'avc1.640032',
            bandwidth: 2000000,
            baseUrl: 'https://xy110x120.mcdn.bilivideo.cn/v1080.m4s',
            backupUrl: ['https://szbdyd.com/v1080.m4s', 'https://upos-sz-mirrorhw.bilivideo.com/v1080.m4s']
          }
        ]
      }
    }
  });

  assert.equal(parsed.audio.codecs, 'mp4a.40.2');
  assert.equal(parsed.audio.label, 'AAC');
  assert.equal(parsed.audio.url, 'https://upos-sz-mirrorcos.bilivideo.com/aac.m4s');
  assert.deepEqual(parsed.audio.backupUrls, ['https://cn-gdgz-ct-01.mcdn.bilivideo.cn:486/aac.m4s']);

  assert.equal(parsed.variants[0].url, 'https://upos-sz-mirrorhw.bilivideo.com/v1080.m4s');
  assert.deepEqual(parsed.variants[0].backupUrls, [
    'https://xy110x120.mcdn.bilivideo.cn/v1080.m4s',
    'https://szbdyd.com/v1080.m4s'
  ]);
  assert.equal(parsed.variants[0].audioUrl, 'https://upos-sz-mirrorcos.bilivideo.com/aac.m4s');
  assert.deepEqual(parsed.variants[0].audioBackupUrls, ['https://cn-gdgz-ct-01.mcdn.bilivideo.cn:486/aac.m4s']);
});

test('douyinParseDetail handles portrait short-edge height, backups, mp3 exclusion, and image posts', () => {
  const detail = LinkParse.douyinParseDetail({
    aweme_detail: {
      aweme_id: '7311111111111111111',
      desc: '竖屏测试视频',
      author: { nickname: '大肥鱼' },
      video: {
        duration: 15400,
        bit_rate_audio: [
          {
            audio_meta: {
              size: 123456,
              bitrate: 64000,
              url_list: { main_url: 'https://v26.douyinvod.com/a1.mp4', backup_url: 'https://v3.douyinvod.com/a2.mp4' }
            }
          }
        ],
        bit_rate: [
          {
            bit_rate: 1500000,
            is_bytevc1: 0,
            gear_name: 'normal_1080',
            play_addr: {
              width: 1080,
              height: 1920,
              data_size: 3000000,
              url_list: ['https://v26.douyinvod.com/bg.mp3', 'https://v26.douyinvod.com/v1.mp4', 'https://v3.douyinvod.com/v2.mp4']
            }
          }
        ]
      }
    }
  });

  assert.equal(detail.duration, 15);
  assert.equal(detail.isImagePost, false);
  assert.equal(detail.variants.length, 1);
  assert.equal(detail.variants[0].height, 1080);
  assert.equal(detail.variants[0].url, 'https://v26.douyinvod.com/v1.mp4');
  assert.deepEqual(detail.variants[0].backupUrls, ['https://v3.douyinvod.com/v2.mp4']);
  assert.deepEqual(detail.variants[0].audioBackupUrls, ['https://v3.douyinvod.com/a2.mp4']);
  assert.equal(detail.variants[0].merge, true);

  const imgPost = LinkParse.douyinParseDetail({
    aweme_detail: {
      aweme_id: '7322222222222222222',
      aweme_type: 68,
      desc: '图文笔记',
      images: [{ url_list: ['https://p3.douyinpic.com/1.webp'] }]
    }
  });
  assert.equal(imgPost.variants.length, 0);
  assert.equal(imgPost.isImagePost, true);
});

test('detectLink handles full Douyin share copywriting with timestamps, @mentions, #tags and bare domain links', () => {
  const fullShare =
    '3.84 06/01 J@i.Ch :6pm xFu:/ 少年间不动声色的善意，食堂里班长一句叮嘱，藏着满满的温柔 # 影视剪辑 # 原创剪辑 # 好剧推荐下集更精彩 # 抖音精选App征稿中 # 抖音小助手dou上热门 @DOU+上热门 @抖音小助手 @抖音精选小助手  https://v.douyin.com/1xennANFKmw/ 复制此链接，打开Dou音搜索，直接观看视频！';
  const parsed = LinkParse.detectLink(fullShare);
  assert.equal(parsed.kind, 'douyin-short');
  assert.equal(parsed.code, '1xennANFKmw');
  assert.equal(parsed.url, 'https://v.douyin.com/1xennANFKmw/');

  const bareDomain = LinkParse.detectLink('复制这段文字打开 v.douyin.com/1xennANFKmw/ 看视频');
  assert.equal(bareDomain.kind, 'douyin-short');
  assert.equal(bareDomain.code, '1xennANFKmw');
  assert.equal(bareDomain.url, 'https://v.douyin.com/1xennANFKmw/');
});

test('douyinParseDetail supports camelCase videoDetail, protocol-relative URLs and item_list', () => {
  const ssr = LinkParse.douyinParseDetail({
    videoDetail: {
      awemeId: '7699321317447201378',
      desc: 'SSR 详情测试',
      authorInfo: { nickname: '作者A' },
      video: {
        duration: 20000,
        bitRateAudio: [
          {
            size: 50000,
            bitrate: 128000,
            playAddr: [{ src: '//v26-web.douyinvod.com/audio.mp4' }]
          }
        ],
        bitRateList: [
          {
            gearName: 'normal_1080',
            width: 1920,
            height: 1080,
            bitRate: 2200000,
            dataSize: 4000000,
            format: 'dash',
            playAddr: [{ src: '//v26-web.douyinvod.com/v1080.mp4' }]
          }
        ]
      }
    }
  });

  assert.equal(ssr.id, '7699321317447201378');
  assert.equal(ssr.owner, '作者A');
  assert.equal(ssr.audio.url, 'https://v26-web.douyinvod.com/audio.mp4');
  assert.equal(ssr.variants[0].height, 1080);
  assert.equal(ssr.variants[0].url, 'https://v26-web.douyinvod.com/v1080.mp4');
  assert.equal(ssr.variants[0].merge, true);

  const fromItemList = LinkParse.douyinParseDetail({
    item_list: [
      {
        aweme_id: '7699321317447201378',
        desc: 'item_list 测试',
        video: {
          play_addr: { width: 720, height: 1280, url_list: ['//v3.douyinvod.com/v.mp4'] }
        }
      }
    ]
  });
  assert.equal(fromItemList.id, '7699321317447201378');
  assert.equal(fromItemList.variants[0].height, 720);
  assert.equal(fromItemList.variants[0].url, 'https://v3.douyinvod.com/v.mp4');
});
