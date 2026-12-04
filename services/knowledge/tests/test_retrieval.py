from test_store import document, snapshot


def test_chinese_alias_filters_and_explicit_snapshot(store):
    store.import_snapshot(snapshot(), [document(), document('book:1', type='book'), document('en:1', language='en')], [])
    result = store.search('小吉祥草王', 'zh-CN', ['quest'], None, 10)
    assert [s['documentId'] for s in result['sources']] == ['quest:1']
    assert result['mode'] == 'lexical'
    assert not store.status()['retrieval']['semantic']
    assert store.search('zzzz_no_match', 'zh-CN', [], None, 10)['total'] == 0


def test_exact_alias_is_not_lost_behind_lexical_candidate_cap(store):
    distractors = [document(f'distractor:{i}', text='小吉祥草王', title='其他实体', metadata={}) for i in range(240)]
    exact = document('target:401', title='纳西妲', text='她守护须弥。')
    store.import_snapshot(snapshot(), [*distractors, exact], [])
    assert store.search('小吉祥草王', 'zh-CN', ['quest'], None, 1)['sources'][0]['documentId'] == 'target:401'


def test_lexical_search_uses_snapshot_token_index_with_bounded_database_work(store, monkeypatch):
    store.import_snapshot(snapshot(), (document(f'quest:{i}') for i in range(1000)), [])
    connect = store._connect
    work = [0]
    queries = []
    entity_queries = []
    def instrumented_connect():
        db = connect()
        def progress():
            work[0] += 1000
            return int(work[0] > 1000000)
        db.set_progress_handler(progress, 1000)
        def trace(sql):
            if 'SELECT c.id, matched.hits' in sql:
                queries.append(sql)
            elif sql.startswith('SELECT c.id') and 'entity_names' in sql:
                entity_queries.append(sql)
        db.set_trace_callback(trace)
        return db
    monkeypatch.setattr(store, '_connect', instrumented_connect)
    # An accidental full postings scan for each chunk exceeds this deterministic
    # SQLite VM budget; token-index access finishes comfortably without timing.
    result = store.search('纳西妲', 'zh-CN', ['quest'], None, 10)
    assert len(result['sources']) == 10
    assert work[0] < 1000000
    db = connect()
    try:
        plan = [row['detail'] for row in db.execute('EXPLAIN QUERY PLAN ' + queries[0]).fetchall()]
        entity_plan = [row['detail'] for row in db.execute('EXPLAIN QUERY PLAN ' + entity_queries[0]).fetchall()]
    finally:
        db.close()
    assert any('tokens_covering_lookup' in step and 'token=?' in step for step in plan)
    assert any('entity_names_covering_lookup' in step and 'name=?' in step for step in entity_plan)


def test_natural_english_question_prioritizes_named_subject_over_common_words(store):
    target = document('nahida', title='Nahida', language='en', text='Nahida protects Sumeru.', metadata={})
    distractor = document('weather', title='Daily records', language='en', text='Who is this and what does she do for the quiet city? This describes what the people know and who they see.', metadata={})
    store.import_snapshot(snapshot(), [target, distractor], [])
    result = store.search('Who is Nahida and what does she do for Sumeru?', 'en', [], None, 1)
    assert result['sources'][0]['documentId'] == 'nahida'


def test_natural_chinese_question_prioritizes_subject_over_function_words(store):
    target = document('nahida', text='纳西妲守护须弥。', metadata={})
    distractor = document('daily', title='日常值班记录', text='请问这是谁，她在什么地方做什么？我在这里做事，这是什么，这是哪一位？', metadata={})
    store.import_snapshot(snapshot(), [target, distractor], [])
    result = store.search('请问纳西妲是谁，她在须弥做什么？', 'zh-CN', [], None, 1)
    assert result['sources'][0]['documentId'] == 'nahida'


def test_rare_content_term_outranks_several_common_content_terms(store):
    target = document('rare', title='Fragment A', language='en', text='A starlattice.', metadata={})
    background = [document(f'common:{i}', title=f'Record {i}', language='en', text='Common stories people.', metadata={}) for i in range(100)]
    store.import_snapshot(snapshot(), [target, *background], [])
    assert store.search('starlattice common stories people', 'en', [], None, 1)['sources'][0]['documentId'] == 'rare'


def test_natural_question_body_evidence_beats_generic_ui_entity_titles(store):
    narrative = document('narrative', title='Rhea · Records', type='character', language='en', text="After illness delayed Rhea's facility review, she completed it at three am and canceled her book purchase reward.", metadata={})
    card = document('rhea', title='Rhea', type='character', language='en', text='Rhea is a guard.', metadata={})
    ui = [document('time-ui', title='Completion Time', type='other', language='en', text='Completion Time', metadata={}),
          document('reward-ui', title='Reward', type='other', language='en', text='Reward', metadata={})]
    store.import_snapshot(snapshot(), [narrative, card, *ui], [])
    result = store.search("After illness delayed Rhea's review, what completion time and canceled reward did she record?", 'en', [], None, 1)
    assert result['sources'][0]['documentId'] == 'narrative'
    assert store.search('Rhea', 'en', [], None, 1)['sources'][0]['documentId'] == 'rhea'
    assert store.search('「Rhea」', 'en', [], None, 1)['sources'][0]['documentId'] == 'rhea'


def test_possessive_fragment_does_not_expand_unrelated_candidates_and_exact_symbol_lookup_survives(store):
    target = document('record', title='Rhea · Records', type='character', language='en', text="Rhea's review ended with her book reward canceled.", metadata={})
    backgrounds = [document(f'courier:{i}', title=f'Diary {i}', type='book', language='en', text="A courier's routine.", metadata={}) for i in range(200)]
    symbol = document('symbol', title='S', type='weapon', language='en', text='An alphabetic codename.', metadata={})
    store.import_snapshot(snapshot(), [target, symbol, *backgrounds], [])
    result = store.search('After Rhea’s review, when did she cancel her book reward?', 'en', [], None, 10)
    assert result['total'] == 1
    assert result['sources'][0]['documentId'] == 'record'
    assert store.search('S', 'en', [], None, 1)['sources'][0]['documentId'] == 'symbol'


def test_long_exact_alias_with_single_quote_wrappers_survives_candidate_cap(store):
    name = 'The Pale Princess and the Six Pygmies'
    target = document('volume', title='Old volume', type='book', language='en', text='A narrative passage from an old book. ' * 50, metadata={'aliases': [name]})
    mentions = [document(f'mention:{i}', title=f'Reference {i}', type='other', language='en', text=name, metadata={}) for i in range(240)]
    store.import_snapshot(snapshot(), [target, *mentions], [])
    for query in (name, '"' + name + '"', "'" + name + "'", '‘' + name + '’'):
        assert store.search(query, 'en', [], None, 1)['sources'][0]['documentId'] == 'volume'


def test_chinese_query_stopwords_strip_question_fragments_without_dropping_entities():
    from knowledge.retrieval import query_terms
    terms = query_terms('请问我们现在已经知道派蒙为什么没有不是可以就是应该如果但是所以因为有什么是什么和纳西妲的关系？')
    for noise in ('为什', '有什', '是什', '我们', '现在', '已经', '知道', '没有', '不是', '可以', '就是', '应该', '如果', '但是', '所以', '因为'):
        assert noise not in terms
    for entity in ('派蒙', '纳西', '西妲'):
        assert entity in terms


def test_long_query_with_high_frequency_distractors_bounds_work_and_ranks_target_first(store, monkeypatch):
    distractors = [
        document(
            f'noise:{i}',
            title=f'日常记录 {i}',
            type='dialogue',
            text='我们现在已经知道没有不是可以就是应该这样日常记录对话内容很多。',
            metadata={},
        )
        for i in range(2500)
    ]
    targets = [
        document('target:1', title='古恩希尔德家训', type='character', text='古恩希尔德家族与蒲公英骑士的传承。', metadata={}),
        document('target:2', title='骑士团旧记', type='book', text='蒲公英骑士曾守护古恩希尔德的誓言。', metadata={}),
    ]
    store.import_snapshot(snapshot(), [*distractors, *targets], [])
    connect = store._connect
    queries = []
    work = [0]

    def instrumented_connect():
        db = connect()
        def progress():
            work[0] += 1000
            return int(work[0] > 400000)
        db.set_progress_handler(progress, 1000)
        def trace(sql):
            if 'SELECT c.id, matched.hits' in sql:
                queries.append(sql)
        db.set_trace_callback(trace)
        return db

    monkeypatch.setattr(store, '_connect', instrumented_connect)
    result = store.search('请问我们现在已经知道为什么没有古恩希尔德和蒲公英骑士的日常记录不是吗？', 'zh-CN', None, None, 10)
    top_ids = [s['documentId'] for s in result['sources'][:2]]
    assert set(top_ids) == {'target:1', 'target:2'}
    assert len(queries) == 1
    assert 'ORDER BY hits DESC, chunk_id LIMIT 2000' in queries[0]
    assert work[0] < 400000
    db = connect()
    try:
        plan = [row['detail'] for row in db.execute('EXPLAIN QUERY PLAN ' + queries[0]).fetchall()]
    finally:
        db.close()
    assert any('tokens_covering_lookup' in step and 'token=?' in step for step in plan)


def test_narrow_type_filter_expands_candidates_without_losing_recall(store, monkeypatch):
    dialogues = [
        document(f'dlg:{i}', title=f'对话 {i}', type='dialogue', text='星海远航启程。', metadata={})
        for i in range(2100)
    ]
    books = [
        document(f'book:{i}', title=f'古籍 {i}', type='book', text='星海之卷记录了古老航线。', metadata={})
        for i in range(3)
    ]
    store.import_snapshot(snapshot(), [*dialogues, *books], [])
    connect = store._connect
    queries = []

    def instrumented_connect():
        db = connect()
        def trace(sql):
            if 'SELECT c.id, matched.hits' in sql:
                queries.append(sql)
        db.set_trace_callback(trace)
        return db

    monkeypatch.setattr(store, '_connect', instrumented_connect)
    result = store.search('星海远航', 'zh-CN', ['book'], None, 10)
    found = {s['documentId'] for s in result['sources']}
    assert found == {'book:0', 'book:1', 'book:2'}
    assert len(queries) >= 2
    assert 'LIMIT 2000' in queries[0]
    assert 'LIMIT 10000' in queries[1]


def test_cross_language_shared_terms_expand_candidates_for_target_locale(store, monkeypatch):
    english_docs = [
        document(f'en:{i}', title=f'Entry {i}', type='dialogue', language='en', text='abyssal chronicle 404 note', metadata={})
        for i in range(2100)
    ]
    chinese_docs = [
        document(f'zh:{i}', title=f'记录 {i}', type='book', language='zh-CN', text='关于 abyssal 遗迹的记载。', metadata={})
        for i in range(2)
    ]
    store.import_snapshot(snapshot(), [*english_docs, *chinese_docs], [])
    connect = store._connect
    queries = []

    def instrumented_connect():
        db = connect()
        def trace(sql):
            if 'SELECT c.id, matched.hits' in sql:
                queries.append(sql)
        db.set_trace_callback(trace)
        return db

    monkeypatch.setattr(store, '_connect', instrumented_connect)
    result = store.search('abyssal chronicle 404', 'zh-CN', None, None, 10)
    found = {s['documentId'] for s in result['sources']}
    assert found == {'zh:0', 'zh:1'}
    assert len(queries) >= 2
    assert 'LIMIT 2000' in queries[0]
    assert 'LIMIT 10000' in queries[1]


def test_all_high_frequency_query_tokens_are_retained_and_return_results(store):
    docs = [
        document(f'paimon:{i}', title=f'旅途记录 {i}', type='dialogue', text='派蒙与旅行者在提瓦特同行。', metadata={})
        for i in range(300)
    ]
    store.import_snapshot(snapshot(), docs, [])
    result = store.search('派蒙 旅行者', 'zh-CN', None, None, 10)
    assert len(result['sources']) == 10
    assert result['total'] >= 10

