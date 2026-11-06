"""补漏系数：日期边界、首次新题、配额与原有冷却上限。全用临时库。"""
import datetime as dt
import json
from pathlib import Path
import random
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import coverage_priority as cp
import daily_review_plan as review
import quiz_scope
import ziliao_performance as perf

DAY = dt.date(2026, 11, 2)
TAG = '数量关系-数学运算-概率问题-@total-probability'
PARENT = TAG.split('-@')[0]


def database(path=':memory:'):
    conn = sqlite3.connect(path)
    conn.executescript('''CREATE TABLE questions(id INTEGER PRIMARY KEY,tags TEXT,category TEXT,
        sub_category TEXT,external_id TEXT,batch_id TEXT);
      CREATE TABLE practice_answers(id INTEGER PRIMARY KEY,question_id INTEGER,user_answer TEXT,
        time_spent_sec INTEGER,answered_at TEXT,is_correct INTEGER);''')
    return conn


def answer(conn, qid, when='2026-11-02 04:00:00', text='A', seconds=30):
    conn.execute('INSERT OR IGNORE INTO questions(id,tags) VALUES (?,?)', (qid, json.dumps([TAG])))
    conn.execute('INSERT INTO practice_answers(question_id,user_answer,time_spent_sec,answered_at,is_correct) VALUES (?,?,?,?,1)',
                 (qid, text, seconds, when))


class CoveragePriorityTest(unittest.TestCase):
    def test_linear_decay_and_dates(self):
        self.assertEqual([cp.multiplier(n, DAY) for n in (0,12,24,40)], [3,2,1,1])
        for day in (dt.date(2026,11,1),dt.date(2026,12,1),dt.date(2027,1,6)):
            self.assertEqual(cp.multiplier(0,day),1)
        self.assertEqual(cp.multiplier(0,dt.date(2026,11,30)),3)

    def test_only_first_effective_new_questions_and_local_date(self):
        with database() as conn:
            answer(conn,1,'2026-11-01 15:59:59')
            answer(conn,1)  # 月前旧题的重做
            answer(conn,2,'2026-11-01 16:00:00')  # 北京时间已进活动期
            answer(conn,3,text='',seconds=4)
            answer(conn,3)  # 快速跳过后的重做也不抵扣
            answer(conn,4,text='',seconds=5)
            answer(conn,5,'2026-11-03 04:00:00')  # 未来记录
            conn.execute('INSERT INTO questions(id,tags) VALUES(6,?)',(json.dumps([TAG]),))
            before=conn.total_changes
            result=cp.tag_boosts([TAG,'other'],conn=conn,today=DAY)
            self.assertEqual(result[TAG]['completed'],2)
            self.assertAlmostEqual(result[TAG]['multiplier'],3-2/12)
            self.assertEqual(conn.total_changes,before)
            self.assertNotIn('other',result)

    def test_scope_preserves_explicit_requests_and_full_catalog(self):
        other=PARENT+'-@ordinary'
        nodes={PARENT:{'tag':PARENT,'title':'概率问题','parentTag':'数量关系-数学运算'},
               TAG:{'tag':TAG,'title':'全概率','parentTag':PARENT},
               other:{'tag':other,'title':'普通','parentTag':PARENT}}
        boost={TAG:{'multiplier':3,'completed':0}}
        with patch.object(cp,'tag_boosts',return_value=boost):
            slots=quiz_scope.scope_slots(PARENT,1,nodes=nodes,usage={TAG:1,other:0})
            self.assertEqual(slots[0]['tag'],TAG)
            self.assertEqual(quiz_scope.scope_slots(TAG,5,nodes=nodes)[0]['count'],5)
            self.assertEqual(len(quiz_scope.scope_slots(PARENT,1,nodes=nodes,all_leaves=True)),2)
            for n in (2,3,7,15):
                slots=quiz_scope.scope_slots(PARENT,n,nodes=nodes)
                self.assertEqual(sum(s['count'] for s in slots),n)
                self.assertTrue(all(s['count']>=1 for s in slots))
        with patch.object(cp,'tag_boosts',return_value={}):
            slots=quiz_scope.scope_slots(PARENT,1,nodes=nodes,usage={TAG:1,other:0})
            self.assertEqual(slots[0]['tag'],other)

    def test_daily_review_boost_and_cooldown_caps(self):
        # 计划器重构后 review.spread/allocate 已移除：加权归 coverage_priority.multiplier，
        # 单点上限归 POLICIES['数量关系']['per_point']（每天同一点最多 3 题）。
        self.assertEqual(cp.multiplier(0, DAY), 3)
        self.assertEqual(cp.multiplier(40, DAY), 1)
        low, high = review.POLICIES['数量关系']['per_point']
        self.assertEqual((low, high), (1, 3))

    def test_data_kinds_decay_from_actual_answers_and_stop(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp=Path(tmp);db=tmp/'test.db';batch='test'
            (tmp/batch).mkdir()
            (tmp/batch/'M01-plan.json').write_text(json.dumps({'id':'M01','slots':[{'kind':'text_reading'}]}))
            with database(db) as conn:
                for i in range(1,13):
                    answer(conn,i)
                    conn.execute('UPDATE questions SET category=?,external_id=?,batch_id=? WHERE id=?',
                                 ('资料分析','x-M01-Q1',batch,i))
            active=perf.adaptive_plan(db,DAY,tmp)
            self.assertEqual(active['coverage_priority']['text_reading']['multiplier'],2)
            self.assertEqual(active['coverage_priority']['chart_match']['multiplier'],3)
            self.assertNotIn('judge',active['coverage_priority'])
            ended=perf.adaptive_plan(db,dt.date(2026,12,1),tmp)
            self.assertEqual(ended['coverage_priority'],{})

    def test_generator_honors_explicit_database(self):
        from quiz_generator import resolve_slots
        other=PARENT+'-@ordinary'
        nodes={PARENT:{'tag':PARENT,'title':'概率问题','parentTag':'数量关系-数学运算'},
               TAG:{'tag':TAG,'title':'全概率','parentTag':PARENT},
               other:{'tag':other,'title':'普通','parentTag':PARENT}}
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'isolated.db'
            with database(path) as conn:
                for n in range(24):
                    answer(conn,n+1)
            args=SimpleNamespace(module='数量关系',tag=PARENT,count=1,difficulty='mid',blueprint=None,db=path)
            with patch.object(quiz_scope,'catalog',return_value=nodes), \
                 patch('kaofa_variants.leaf_usage',return_value={TAG:1,other:0}), \
                 patch.object(cp,'local_today',return_value=DAY):
                _,slots=resolve_slots(args)
            self.assertEqual(slots[0]['tag'],other)


if __name__=='__main__':
    unittest.main()
